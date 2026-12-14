import { localToday } from '#/lib/leads'
import { and, asc, eq, lte, sql } from 'drizzle-orm'
import { schema, type Db } from '#/db'
import { createId } from '#/lib/id'
import { addDays } from '#/lib/invoices'
import { hasEnded, nextRunAfter } from '#/lib/recurring'
import {
  batch,
  incrementInvoiceNumber,
  invoiceNumberSql,
  logInvoiceEventIf,
  rowCount,
} from '#/server/invoices'
import type { JobMessage } from './messages'
import {
  sendInvoiceEmail,
  type SendInvoiceResult,
} from '#/server/invoice-email'

const { recurringSchedules, invoices, invoiceItems, clients } = schema

export interface RecurringDeps {
  apiKey: string | undefined
  from: string
  origin: string
  fetcher?: typeof fetch
}

export type RecurringOutcome =
  | { status: 'created'; invoiceId: string; sent: boolean | null }
  | { status: 'skipped' }

/**
 * Finds the schedules that are due today and returns one queue message for
 * each, up to the limit, oldest run date first. The message carries the run
 * date that was read, so the consumer can tell that the run already happened.
 */
export async function queueRecurringRuns(
  db: Db,
  now: Date,
  limit: number,
): Promise<JobMessage[]> {
  const config = await db.query.settings.findFirst()
  if (!config) return []
  const today = localToday(now, config.timeZone)

  const due = await db
    .select({
      id: recurringSchedules.id,
      nextRunDate: recurringSchedules.nextRunDate,
    })
    .from(recurringSchedules)
    .innerJoin(clients, eq(clients.id, recurringSchedules.clientId))
    .where(
      and(
        eq(recurringSchedules.active, true),
        eq(clients.archived, false),
        lte(recurringSchedules.nextRunDate, today),
      ),
    )
    .orderBy(asc(recurringSchedules.nextRunDate), asc(recurringSchedules.id))
    .limit(limit)
  return due.map(({ id, nextRunDate }) => ({
    type: 'recurring-run',
    scheduleId: id,
    runDate: nextRunDate,
  }))
}

/**
 * The consumer of a `recurring-run` message. It writes in one batch guarded by
 * the run date in the message, so a message delivered twice, or a run that was
 * already done, creates no second invoice. A creation error throws, so the
 * queue retries the message. A failed email does not: the invoice exists, the
 * run date has moved on, and a retry would find nothing to do. The draft stays
 * for the owner to send.
 */
export async function runRecurringSchedule(
  db: Db,
  deps: RecurringDeps,
  scheduleId: string,
  runDate: string,
  now: Date,
): Promise<RecurringOutcome> {
  const skipped: RecurringOutcome = { status: 'skipped' }
  const config = await db.query.settings.findFirst()
  if (!config) return skipped
  const today = localToday(now, config.timeZone)

  const [row] = await db
    .select({ schedule: recurringSchedules })
    .from(recurringSchedules)
    .innerJoin(clients, eq(clients.id, recurringSchedules.clientId))
    .where(
      and(
        eq(recurringSchedules.id, scheduleId),
        eq(recurringSchedules.active, true),
        eq(clients.archived, false),
        eq(recurringSchedules.nextRunDate, runDate),
      ),
    )
  if (!row) return skipped
  const { schedule } = row

  // Reached its end before this run, for example a schedule resumed after it
  // ended or edited to a lower limit. It makes no invoice.
  if (hasEnded(schedule)) {
    await db
      .update(recurringSchedules)
      .set({ active: false })
      .where(
        and(
          eq(recurringSchedules.id, schedule.id),
          eq(recurringSchedules.nextRunDate, schedule.nextRunDate),
        ),
      )
    return skipped
  }

  const invoiceId = createId()
  const nextRunDate = nextRunAfter(
    schedule.nextRunDate,
    schedule.interval,
    today,
  )
  const claimed = sql`exists (select 1 from ${recurringSchedules} where ${recurringSchedules.id} = ${schedule.id} and ${recurringSchedules.active} = 1 and ${recurringSchedules.nextRunDate} = ${schedule.nextRunDate})`
  const created = sql`exists (select 1 from ${invoices} where ${invoices.id} = ${invoiceId})`
  const number = invoiceNumberSql(today)

  const [inserted] = await batch(db, [
    db
      .insert(invoices)
      .select(
        sql`select ${invoiceId}, ${number}, ${schedule.clientId}, 'draft', ${today}, ${addDays(today, config.paymentTermDays)}, ${config.currency}, null, null, ${config.taxRateBps}, 0, null, null, null, null, '', '', null, null, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), null, null, '', null, null, 0 where ${claimed}`,
      )
      .returning({ id: invoices.id }),
    ...schedule.items.map((item, index) =>
      db
        .insert(invoiceItems)
        .select(
          sql`select ${createId()}, ${invoiceId}, ${item.description}, ${item.quantity}, ${item.unitPrice}, ${index}, ${item.taxable === false ? 0 : 1}, '' where ${created}`,
        ),
    ),
    logInvoiceEventIf(
      db,
      invoiceId,
      'created',
      'From a recurring schedule',
      created,
    ),
    incrementInvoiceNumber(db, created),
    db
      .update(recurringSchedules)
      .set({
        nextRunDate,
        runCount: sql`${recurringSchedules.runCount} + 1`,
        // Ends the schedule when the next run falls after its end date
        // or this invoice was its last.
        active: sql`not ((${recurringSchedules.endDate} is not null and ${nextRunDate} > ${recurringSchedules.endDate}) or (${recurringSchedules.maxRuns} is not null and ${recurringSchedules.runCount} + 1 >= ${recurringSchedules.maxRuns}))`,
      })
      .where(
        and(
          eq(recurringSchedules.id, schedule.id),
          eq(recurringSchedules.active, true),
          eq(recurringSchedules.nextRunDate, schedule.nextRunDate),
        ),
      ),
  ])
  if (rowCount(inserted) === 0) return skipped

  if (!schedule.autoSend) return { status: 'created', invoiceId, sent: null }

  try {
    const sent: SendInvoiceResult = await sendInvoiceEmail(db, deps, invoiceId)
    if (!sent.ok) {
      console.error(`recurring: ${schedule.id} not sent. ${sent.error}`)
    }
    return { status: 'created', invoiceId, sent: sent.ok }
  } catch (error) {
    console.error(`recurring: ${schedule.id} not sent`, error)
    return { status: 'created', invoiceId, sent: false }
  }
}
