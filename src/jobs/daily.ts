import { localToday } from '#/lib/leads'
import { DEFAULT_TIME_ZONE } from '#/lib/settings'
import { and, eq, lt } from 'drizzle-orm'
import { createDb, schema, type Db } from '#/db'
import { sendLeadDigest, type LeadDigestResult } from '#/server/lead-email'
import { sendLeadPush, type LeadPushResult } from '#/server/lead-push'
import { sendQuoteReminders } from '#/server/quote-email'
import { refreshRates } from '#/server/exchange-rates'
import { batch, rowCount, statusEvent, statusUpdate } from '#/server/invoices'
import { expireQuotes } from '#/server/quotes'
import { dailyLimits, type DailyLimitVars } from './limits'
import { sendDueReminders } from './reminders'
import { runRecurringSchedules } from './recurring'

export type DailyEnv = Pick<Env, 'DB' | 'RESEND_API_KEY' | 'EMAIL_FROM'> &
  DailyLimitVars & {
    APP_ORIGIN: string
    VAPID_PUBLIC_KEY?: string
    VAPID_PRIVATE_KEY?: string
  }

export interface DailyJobResult {
  markedOverdue: number
  quotesExpired: number
  quoteRemindersSent: number
  leadDigestSent: boolean
  leadPushSent: number
  leadPushRemoved: number
  remindersSent: number
  remindersFailed: number
  recurringCreated: number
  recurringSent: number
  recurringFailed: number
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
 * Worst-case D1 queries and external fetches per step on the Workers Free plan,
 * which allows 50 of each per invocation (a `db.batch()` is one query). A step
 * that changes its queries or caps must keep the sum under the limit. The
 * worst-case test in daily.test.ts measures the real totals.
 *
 * The table assumes the default caps. The vars in limits.ts change them.
 *
 * | step              | D1 | fetches |
 * | ----------------- | -- | ------- |
 * | overdue           | 2  | 0       |
 * | exchange rates    | 2  | 1       |
 * | quote expiry      | 1  | 0       |
 * | quote reminders   | 4  | 10      |
 * | lead digest       | 5  | 1       |
 * | lead push         | 4  | 5       |
 * | invoice reminders | 6  | 20      |
 * | recurring         | 22 | 2       |
 * | total             | 46 | 39      |
 */
async function executeDailyJobs(
  env: DailyEnv,
  now: Date = new Date(),
  fetcher?: typeof fetch,
): Promise<DailyJobResult> {
  const db = createDb(env.DB)
  const email = {
    apiKey: env.RESEND_API_KEY,
    from: env.EMAIL_FROM,
    origin: env.APP_ORIGIN,
    fetcher,
  }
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

  const quoteReminders = await step(
    'quote reminders',
    { sent: 0, failed: 0 },
    () => sendQuoteReminders(db, email, now, limits.quoteReminders),
  )
  console.log(
    `daily: sent ${quoteReminders.sent} quote reminders, ${quoteReminders.failed} failed`,
  )

  const leadDigest = await step(
    'lead digest',
    { sent: false, reason: 'failed' } as LeadDigestResult,
    () => sendLeadDigest(db, email, now),
  )
  console.log(
    `daily: lead digest ${leadDigest.sent ? 'sent' : `skipped (${leadDigest.reason})`}`,
  )

  const leadPush = await step(
    'lead push',
    { sent: 0, failed: 0, removed: 0 } as LeadPushResult,
    () =>
      sendLeadPush(
        db,
        {
          vapidPublicKey: env.VAPID_PUBLIC_KEY,
          vapidPrivateKey: env.VAPID_PRIVATE_KEY,
          origin: env.APP_ORIGIN,
          fetcher,
        },
        now,
        limits.pushDevices,
      ),
  )
  console.log(
    `daily: lead push sent ${leadPush.sent}, ${leadPush.failed} failed, ${leadPush.removed} removed${leadPush.skipped ? ` (skipped: ${leadPush.skipped})` : ''}`,
  )

  const reminders = await step(
    'invoice reminders',
    { sent: 0, failed: 0 },
    () => sendDueReminders(db, email, now, limits.invoiceReminders),
  )
  console.log(
    `daily: sent ${reminders.sent} reminders, ${reminders.failed} failed`,
  )

  const recurring = await step(
    'recurring invoices',
    { created: 0, sent: 0, failed: 0 },
    () => runRecurringSchedules(db, email, now, limits.recurring),
  )
  console.log(
    `daily: created ${recurring.created} recurring invoices, sent ${recurring.sent}, ${recurring.failed} failed`,
  )

  if (failures.length === 1) throw failures[0].error
  if (failures.length > 1) {
    throw new AggregateError(
      failures.map((f) => f.error),
      `${failures.length} steps failed: ${failures.map((f) => f.step).join(', ')}`,
    )
  }

  return {
    markedOverdue,
    quotesExpired,
    quoteRemindersSent: quoteReminders.sent,
    leadDigestSent: leadDigest.sent,
    leadPushSent: leadPush.sent,
    leadPushRemoved: leadPush.removed,
    remindersSent: reminders.sent,
    remindersFailed: reminders.failed,
    recurringCreated: recurring.created,
    recurringSent: recurring.sent,
    recurringFailed: recurring.failed,
  }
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
