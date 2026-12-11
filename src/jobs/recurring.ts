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
import {
  sendInvoiceEmail,
  type SendInvoiceResult,
} from '#/server/invoice-email'

const { recurringSchedules, invoices, invoiceItems, clients } = schema

/**
 * An auto-sent schedule costs 8 D1 queries and one Resend call, and the whole
 * daily cron must stay under the free plan's 50 queries. The rest run the next
 * day.
 */
export const MAX_SCHEDULES_PER_RUN = 2

/**
 * A failed creation batch costs one query and takes no slot, so a few broken
 * schedules cannot hold back the rest. Worst case at the default cap: 4 failed
 * batches and 2 auto-sent invoices, 20 queries.
 */
const SPARE_SCHEDULES = 4

export const MAX_SCHEDULE_CANDIDATES = MAX_SCHEDULES_PER_RUN + SPARE_SCHEDULES

export interface RecurringDeps {
  apiKey: string | undefined
  from: string
  origin: string
  fetcher?: typeof fetch
}

export interface RecurringResult {
  created: number
  sent: number
  failed: number
}

/**
 * Writes in one batch guarded by the run date that was read, so a repeated or
 * concurrent run cannot bill the same period twice. A schedule whose batch
 * fails stays active and is retried the next run.
 */
export async function runRecurringSchedules(
  db: Db,
  deps: RecurringDeps,
  now: Date,
  limit = MAX_SCHEDULES_PER_RUN,
): Promise<RecurringResult> {
  const result: RecurringResult = { created: 0, sent: 0, failed: 0 }
  const config = await db.query.settings.findFirst()
  if (!config) return result
  const today = localToday(now, config.timeZone)

  const due = await db
    .select({ schedule: recurringSchedules })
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
    .limit(limit + SPARE_SCHEDULES)

  for (const { schedule } of due) {
    if (result.created >= limit) break
    // Reached its end before this run, for example a schedule resumed after
    // it ended or edited to a lower limit. It makes no invoice and takes no slot.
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
      continue
    }
    const invoiceId = createId()
    const nextRunDate = nextRunAfter(
      schedule.nextRunDate,
      schedule.interval,
      today,
    )
    try {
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
      if (rowCount(inserted) === 0) continue
    } catch (error) {
      console.error(`recurring: ${schedule.id} failed`, error)
      continue
    }

    result.created++
    if (!schedule.autoSend) continue

    try {
      const sent: SendInvoiceResult = await sendInvoiceEmail(
        db,
        deps,
        invoiceId,
      )
      if (sent.ok) {
        result.sent++
      } else {
        result.failed++
        console.error(`recurring: ${schedule.id} not sent. ${sent.error}`)
      }
    } catch (error) {
      result.failed++
      console.error(`recurring: ${schedule.id} not sent`, error)
    }
  }

  return result
}
