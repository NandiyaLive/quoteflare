import { and, asc, eq, inArray, lte } from 'drizzle-orm'
import { z } from 'zod'
import { schema, type Db } from '#/db'
import { displayOf, moneyWithBase } from '#/lib/currencies'
import { createId } from '#/lib/id'
import {
  addDays,
  amountDue,
  computeInvoiceTotals,
  toIsoDate,
} from '#/lib/invoices'
import { groupBy } from '#/lib/utils'
import {
  MAX_REMINDERS_PER_RUN,
  REMINDER_LABELS,
  REMINDER_TEMPLATES,
  REMINDER_TYPES,
  reminderFor,
  type ReminderType,
} from '#/lib/reminders'
import { sendEmail } from '#/server/email'
import { buildInvoiceEmail } from '#/server/invoice-email'
import { batch, logInvoiceEvent } from '#/server/invoices'

const { emailLog, invoices, invoiceItems, clients } = schema

export interface ReminderDeps {
  apiKey: string | undefined
  from: string
  origin: string
  fetcher?: typeof fetch
}

export interface ReminderResult {
  sent: number
  failed: number
}

const NONE: ReminderResult = { sent: 0, failed: 0 }

/**
 * A log row that is not `failed` blocks a repeat, even a `pending` one from an
 * interrupted run: a missed reminder beats a duplicate. Reminders that failed
 * before go after the rest, so failures that keep failing cannot take every
 * slot of the run. The cron has a fixed D1 budget, so only the Resend calls go
 * one per email.
 */
export async function sendDueReminders(
  db: Db,
  deps: ReminderDeps,
  now: Date,
  limit = MAX_REMINDERS_PER_RUN,
): Promise<ReminderResult> {
  const settings = await db.query.settings.findFirst()
  if (!settings?.sendReminders) return NONE

  const today = toIsoDate(now)
  const horizon = addDays(today, 3)
  const candidateFilter = and(
    inArray(invoices.status, ['sent', 'overdue']),
    lte(invoices.dueDate, horizon),
  )

  const [candidates, items, logged] = await Promise.all([
    db
      .select({
        id: invoices.id,
        number: invoices.number,
        status: invoices.status,
        dueDate: invoices.dueDate,
        currency: invoices.currency,
        displayCurrency: invoices.displayCurrency,
        displayRate: invoices.displayRate,
        taxRateBps: invoices.taxRateBps,
        discount: invoices.discount,
        advanceBps: invoices.advanceBps,
        advancePaidAt: invoices.advancePaidAt,
        publicToken: invoices.publicToken,
        clientEmail: clients.email,
      })
      .from(invoices)
      .innerJoin(clients, eq(clients.id, invoices.clientId))
      .where(candidateFilter)
      .orderBy(asc(invoices.dueDate), asc(invoices.number)),
    db
      .select({
        invoiceId: invoiceItems.invoiceId,
        quantity: invoiceItems.quantity,
        unitPrice: invoiceItems.unitPrice,
        taxable: invoiceItems.taxable,
      })
      .from(invoiceItems)
      .innerJoin(invoices, eq(invoices.id, invoiceItems.invoiceId))
      .where(candidateFilter),
    db
      .select({
        invoiceId: emailLog.invoiceId,
        type: emailLog.type,
        status: emailLog.status,
      })
      .from(emailLog)
      .innerJoin(invoices, eq(invoices.id, emailLog.invoiceId))
      .where(and(candidateFilter, inArray(emailLog.type, [...REMINDER_TYPES]))),
  ])

  const keyOf = (l: (typeof logged)[number]) => `${l.invoiceId}:${l.type}`
  const alreadySent = new Set(
    logged.filter((l) => l.status !== 'failed').map(keyOf),
  )
  const failedBefore = new Set(
    logged.filter((l) => l.status === 'failed').map(keyOf),
  )
  const itemsByInvoice = groupBy(items, (item) => item.invoiceId)

  const eligible: {
    invoice: (typeof candidates)[number]
    type: ReminderType
    to: string
    retry: boolean
  }[] = []
  for (const invoice of candidates) {
    const type = reminderFor(invoice.status, invoice.dueDate, today)
    if (!type) continue
    const key = `${invoice.id}:${type}`
    if (alreadySent.has(key)) continue
    const to = invoice.clientEmail.trim()
    if (!invoice.publicToken || !z.email().safeParse(to).success) continue
    eligible.push({ invoice, type, to, retry: failedBefore.has(key) })
  }
  const due = eligible
    .sort((a, b) => Number(a.retry) - Number(b.retry))
    .slice(0, limit)
    .map((entry) => ({ ...entry, logId: createId() }))
  if (due.length === 0) return NONE

  await batch(
    db,
    due.map(({ invoice, type, to, logId }) =>
      db.insert(emailLog).values({
        id: logId,
        invoiceId: invoice.id,
        type,
        toAddress: to,
        status: 'pending',
      }),
    ),
  )

  const outcomes: {
    logId: string
    invoiceId: string
    type: ReminderType
    result: SendOutcome
  }[] = []
  for (const { invoice, type, to, logId } of due) {
    const totals = computeInvoiceTotals(
      itemsByInvoice.get(invoice.id) ?? [],
      invoice.taxRateBps,
      invoice.discount,
    )
    const message = {
      from: deps.from,
      to,
      replyTo: settings.replyToEmail || undefined,
      ...(await buildInvoiceEmail(
        {
          businessName: settings.businessName,
          number: invoice.number,
          total: moneyWithBase(
            invoice.currency,
            displayOf(invoice),
          )(amountDue(totals.total, invoice.advanceBps, invoice.advancePaidAt)),
          dueDate: invoice.dueDate,
          url: `${deps.origin}/i/${invoice.publicToken}`,
        },
        REMINDER_TEMPLATES[type],
      )),
    }
    outcomes.push({
      logId,
      invoiceId: invoice.id,
      type,
      result: await sendEmail(deps.apiKey, message, logId, deps.fetcher),
    })
  }

  const sentAt = now.toISOString()
  await batch(
    db,
    outcomes.flatMap(({ logId, invoiceId, type, result }) =>
      result.ok
        ? [
            db
              .update(emailLog)
              .set({ status: 'sent', providerId: result.id })
              .where(eq(emailLog.id, logId)),
            db
              .update(invoices)
              .set({ lastReminderAt: sentAt })
              .where(eq(invoices.id, invoiceId)),
            logInvoiceEvent(db, invoiceId, 'reminded', REMINDER_LABELS[type]),
          ]
        : [
            db
              .update(emailLog)
              .set({ status: 'failed', error: result.error })
              .where(eq(emailLog.id, logId)),
          ],
    ),
  )

  const sent = outcomes.filter((o) => o.result.ok).length
  return { sent, failed: outcomes.length - sent }
}

type SendOutcome = Awaited<ReturnType<typeof sendEmail>>
