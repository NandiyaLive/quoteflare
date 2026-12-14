import { localToday } from '#/lib/leads'
import { and, asc, eq, inArray, lte } from 'drizzle-orm'
import { z } from 'zod'
import { schema, type Db } from '#/db'
import { createId } from '#/lib/id'
import { addDays, computeInvoiceTotals } from '#/lib/invoices'
import {
  REMINDER_LABELS,
  REMINDER_TEMPLATES,
  REMINDER_TYPES,
  reminderFor,
  type ReminderType,
} from '#/lib/reminders'
import { sendEmail } from '#/server/email'
import { buildInvoiceEmail, invoiceEmailInput } from '#/server/invoice-email'
import { batch, logInvoiceEvent } from '#/server/invoices'
import type { JobMessage } from './messages'

const { emailLog, invoices, invoiceItems, clients } = schema

export interface ReminderDeps {
  apiKey: string | undefined
  from: string
  origin: string
  fetcher?: typeof fetch
}

/**
 * Picks the invoices that need a reminder and writes a `pending` log row for
 * each, in one batch. It returns one queue message per row. The consumer sends
 * the email.
 *
 * A log row that is not `failed` blocks a repeat, even a `pending` one from an
 * interrupted run: a missed reminder beats a duplicate. Reminders that failed
 * before go after the rest, so failures that keep failing cannot take every
 * slot of the run.
 */
export async function queueDueReminders(
  db: Db,
  now: Date,
  limit: number,
): Promise<JobMessage[]> {
  const settings = await db.query.settings.findFirst()
  if (!settings?.sendReminders) return []

  const today = localToday(now, settings.timeZone)
  const horizon = addDays(today, 3)
  const candidateFilter = and(
    inArray(invoices.status, ['sent', 'overdue']),
    lte(invoices.dueDate, horizon),
  )

  const [candidates, logged] = await Promise.all([
    db
      .select({
        id: invoices.id,
        status: invoices.status,
        dueDate: invoices.dueDate,
        publicToken: invoices.publicToken,
        clientEmail: clients.email,
      })
      .from(invoices)
      .innerJoin(clients, eq(clients.id, invoices.clientId))
      .where(candidateFilter)
      .orderBy(asc(invoices.dueDate), asc(invoices.number)),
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

  const eligible: {
    invoiceId: string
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
    eligible.push({
      invoiceId: invoice.id,
      type,
      to,
      retry: failedBefore.has(key),
    })
  }
  const due = eligible
    .sort((a, b) => Number(a.retry) - Number(b.retry))
    .slice(0, limit)
    .map((entry) => ({ ...entry, logId: createId() }))
  if (due.length === 0) return []

  await batch(
    db,
    due.map(({ invoiceId, type, to, logId }) =>
      db.insert(emailLog).values({
        id: logId,
        invoiceId,
        type,
        toAddress: to,
        status: 'pending',
      }),
    ),
  )
  return due.map(({ logId }) => ({ type: 'invoice-reminder', logId }))
}

/**
 * The consumer of an `invoice-reminder` message. It sends the email its log row
 * stands for, with the row's ID as Resend's idempotency key, and does nothing
 * when the row is already `sent`, so a message delivered twice sends one email.
 *
 * It marks the row `failed` and throws when anything goes wrong, so the queue
 * retries the message and, after the last retry, moves it to the dead letter
 * queue with the row left `failed`.
 */
export async function sendInvoiceReminder(
  db: Db,
  deps: ReminderDeps,
  logId: string,
  now: Date,
): Promise<'sent' | 'skipped'> {
  const log = (
    await db.select().from(emailLog).where(eq(emailLog.id, logId)).limit(1)
  )[0]
  if (!log?.invoiceId || log.status === 'sent') return 'skipped'
  const invoiceId = log.invoiceId
  const fail = (error: string) =>
    db
      .update(emailLog)
      .set({ status: 'failed', error })
      .where(eq(emailLog.id, logId))

  const type = REMINDER_TYPES.find((t) => t === log.type)
  if (!type) {
    await fail(`${log.type} is not a reminder type.`)
    return 'skipped'
  }

  try {
    const settings = await db.query.settings.findFirst()
    const [invoice] = await db
      .select({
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
      })
      .from(invoices)
      .where(eq(invoices.id, invoiceId))
    if (!settings?.sendReminders || !invoice?.publicToken) {
      await fail('Skipped: reminders are off or the invoice has no link.')
      return 'skipped'
    }
    if (invoice.status !== 'sent' && invoice.status !== 'overdue') {
      await fail(`Skipped: the invoice is ${invoice.status}.`)
      return 'skipped'
    }
    const items = await db
      .select({
        quantity: invoiceItems.quantity,
        unitPrice: invoiceItems.unitPrice,
        taxable: invoiceItems.taxable,
      })
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, invoiceId))
    const totals = computeInvoiceTotals(
      items,
      invoice.taxRateBps,
      invoice.discount,
    )
    const result = await sendEmail(
      deps.apiKey,
      {
        from: deps.from,
        to: log.toAddress,
        replyTo: settings.replyToEmail || undefined,
        ...(await buildInvoiceEmail(
          invoiceEmailInput(
            settings.businessName,
            invoice,
            totals.total,
            `${deps.origin}/i/${invoice.publicToken}`,
          ),
          REMINDER_TEMPLATES[type],
        )),
      },
      logId,
      deps.fetcher,
    )
    if (!result.ok) throw new Error(result.error)

    await batch(db, [
      db
        .update(emailLog)
        .set({ status: 'sent', providerId: result.id, error: null })
        .where(eq(emailLog.id, logId)),
      db
        .update(invoices)
        .set({ lastReminderAt: now.toISOString() })
        .where(eq(invoices.id, invoiceId)),
      logInvoiceEvent(db, invoiceId, 'reminded', REMINDER_LABELS[type]),
    ])
    return 'sent'
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error)).catch(
      () => undefined,
    )
    throw error
  }
}
