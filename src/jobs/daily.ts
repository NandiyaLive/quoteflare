import { localToday } from '#/lib/leads'
import { DEFAULT_TIME_ZONE } from '#/lib/settings'
import { and, eq, inArray, lt } from 'drizzle-orm'
import { createDb, schema, type Db } from '#/db'
import { queueLeadDigest } from '#/server/lead-email'
import { queueLeadPush } from '#/server/lead-push'
import { queueQuoteReminders } from '#/server/quote-email'
import { refreshRates } from '#/server/exchange-rates'
import { batch, rowCount, statusEvent, statusUpdate } from '#/server/invoices'
import { expireQuotes } from '#/server/quotes'
import { dailyLimits, type DailyLimitVars } from './limits'
import {
  enqueue,
  JOB_TYPES,
  type JobMessage,
  type JobQueue,
  type JobType,
} from './messages'
import { queueRecurringRuns } from './recurring'
import { queueDueReminders } from './reminders'

export type DailyEnv = Pick<Env, 'DB'> &
  DailyLimitVars & {
    JOBS: JobQueue
    VAPID_PUBLIC_KEY?: string
    VAPID_PRIVATE_KEY?: string
  }

export interface DailyJobResult {
  markedOverdue: number
  quotesExpired: number
  /** Messages the queue accepted, by type. */
  queued: Record<JobType, number>
}

/**
 * Reads the lapsed invoices, then moves each one and writes its event in one
 * batch. Each event is guarded by the same status check as its update, so an
 * invoice paid in between gets neither.
 */
async function markOverdueInvoices(db: Db, today: string): Promise<number> {
  const lapsed = await db
    .select({ id: schema.invoices.id, dueDate: schema.invoices.dueDate })
    .from(schema.invoices)
    .where(
      and(
        eq(schema.invoices.status, 'sent'),
        lt(schema.invoices.dueDate, today),
      ),
    )
  if (lapsed.length === 0) return 0
  const results = await batch(
    db,
    lapsed.flatMap(({ id, dueDate }) => [
      statusEvent(db, id, 'sent', 'overdue', `Due ${dueDate}`),
      statusUpdate(db, id, 'sent', 'overdue', ''),
    ]),
  )
  return results.filter(
    (result, index) => index % 2 === 1 && rowCount(result) > 0,
  ).length
}

/**
 * Marks the reminder log rows of messages that could not be queued as failed.
 * A `pending` row would otherwise block its reminder for good, and a `failed`
 * one is picked up again by the next run.
 */
async function releaseLogRows(db: Db, messages: JobMessage[]): Promise<void> {
  const ids = messages.flatMap((message) =>
    message.type === 'invoice-reminder' || message.type === 'quote-reminder'
      ? [message.logId]
      : [],
  )
  // D1 allows 100 bound values in a statement, and two go to the update.
  for (let i = 0; i < ids.length; i += 50) {
    await db
      .update(schema.emailLog)
      .set({ status: 'failed', error: 'The message could not be queued.' })
      .where(inArray(schema.emailLog.id, ids.slice(i, i + 50)))
  }
}

/**
 * The cron finds the work and queues it. Each email, push and recurring run is
 * a queue message that the consumer handles in its own invocation, with its own
 * 10 ms of CPU and its own subrequests.
 *
 * Worst-case D1 queries and external fetches in this invocation on the Workers
 * Free plan, which allows 50 of each (a `db.batch()` is one query, and a
 * `sendBatch` call is one fetch of up to 100 messages). The worst-case test in
 * daily.test.ts measures the real totals at the maximum caps.
 *
 * | step              | D1 | fetches |
 * | ----------------- | -- | ------- |
 * | settings          | 1  | 0       |
 * | overdue           | 2  | 0       |
 * | exchange rates    | 2  | 1       |
 * | quote expiry      | 1  | 0       |
 * | quote reminders   | 3  | 0       |
 * | lead digest       | 2  | 0       |
 * | lead push         | 3  | 0       |
 * | invoice reminders | 4  | 0       |
 * | recurring         | 2  | 0       |
 * | queue             | 0  | 16      |
 * | total             | 20 | 17      |
 */
async function executeDailyJobs(
  env: DailyEnv,
  now: Date = new Date(),
  fetcher?: typeof fetch,
): Promise<DailyJobResult> {
  const db = createDb(env.DB)
  const failures: { step: string; error: unknown }[] = []
  const limits = dailyLimits(env)

  // Each step is independent, so a failing one is logged and the rest still run.
  async function step<T>(
    name: string,
    fallback: T,
    run: () => Promise<T>,
  ): Promise<T> {
    try {
      return await run()
    } catch (error) {
      console.error(`daily: ${name} failed`, error)
      failures.push({ step: name, error })
      return fallback
    }
  }

  // Read once. If it fails, the exchange rates step reports the error and the
  // date falls back to the default zone.
  const settingsRead = Promise.resolve(db.query.settings.findFirst())
  const row = await settingsRead.catch(() => undefined)
  // The business day, not the UTC one.
  const today = localToday(now, row?.timeZone ?? DEFAULT_TIME_ZONE)

  const markedOverdue = await step('overdue', 0, () =>
    markOverdueInvoices(db, today),
  )
  console.log(`daily: marked ${markedOverdue} invoices overdue`)

  await step('exchange rates', undefined, async () => {
    const settings = await settingsRead
    if (!settings) return
    const refreshed = await refreshRates(
      db,
      settings.currency,
      settings.approvedCurrencies,
      fetcher,
      now,
    )
    console.log(`daily: ${refreshed ? 'refreshed' : 'kept'} exchange rates`)
  })

  const quotesExpired = await step('quote expiry', 0, () =>
    expireQuotes(db, today),
  )
  console.log(`daily: expired ${quotesExpired} quotes`)

  const messages: JobMessage[] = []

  messages.push(
    ...(await step('quote reminders', [], () =>
      queueQuoteReminders(db, now, limits.quoteReminders),
    )),
  )
  messages.push(
    ...(await step('lead digest', [], () => queueLeadDigest(db, now))),
  )
  messages.push(
    ...(await step('lead push', [], async () => {
      const { messages: pushes, skipped } = await queueLeadPush(
        db,
        {
          vapidPublicKey: env.VAPID_PUBLIC_KEY,
          vapidPrivateKey: env.VAPID_PRIVATE_KEY,
        },
        now,
        limits.pushDevices,
      )
      if (skipped) console.log(`daily: lead push skipped (${skipped})`)
      return pushes
    })),
  )
  messages.push(
    ...(await step('invoice reminders', [], () =>
      queueDueReminders(db, now, limits.invoiceReminders),
    )),
  )
  messages.push(
    ...(await step('recurring invoices', [], () =>
      queueRecurringRuns(db, now, limits.recurring),
    )),
  )

  const queued = Object.fromEntries(
    JOB_TYPES.map((type) => [type, 0]),
  ) as Record<JobType, number>
  await step('queue', undefined, async () => {
    const result = await enqueue(env.JOBS, messages)
    for (const message of result.queued) queued[message.type]++
    const failed = result.failed.flatMap((chunk) => chunk.messages)
    if (failed.length > 0) {
      await releaseLogRows(db, failed)
      throw new Error(`${failed.length} messages could not be queued`, {
        cause: result.failed[0].error,
      })
    }
  })
  console.log(
    `daily: queued ${JOB_TYPES.map((type) => `${queued[type]} ${type}`).join(', ')}`,
  )

  if (failures.length === 1) throw failures[0].error
  if (failures.length > 1) {
    throw new AggregateError(
      failures.map((f) => f.error),
      `${failures.length} steps failed: ${failures.map((f) => f.step).join(', ')}`,
    )
  }

  return { markedOverdue, quotesExpired, queued }
}

/**
 * Runs every step even when some fail, then rejects if any failed, so the
 * scheduled invocation reports the failure.
 */
export async function runDailyJobs(
  env: DailyEnv,
  now: Date = new Date(),
  fetcher?: typeof fetch,
): Promise<DailyJobResult> {
  try {
    return await executeDailyJobs(env, now, fetcher)
  } catch (error) {
    console.error('daily: job failed', error)
    throw error
  }
}
