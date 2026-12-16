import { createDb } from '#/db'
import { sendLeadDigest, type LeadDigestResult } from '#/server/lead-email'
import { sendLeadPushToDevice } from '#/server/lead-push'
import { sendQuoteEmails, sendQuoteReminder } from '#/server/quote-email'
import { jobMessageSchema, type JobMessage } from './messages'
import { runRecurringSchedule } from './recurring'
import { sendInvoiceReminder } from './reminders'

export type JobEnv = Pick<Env, 'DB' | 'RESEND_API_KEY' | 'EMAIL_FROM'> & {
  APP_ORIGIN: string
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
}

/** How a consumer finished. `skipped` means there was nothing left to do. */
export type JobOutcome = 'done' | 'skipped'

const outcome = (done: boolean): JobOutcome => (done ? 'done' : 'skipped')

/**
 * Runs one message. Each branch is idempotent, so the queue can deliver a
 * message twice. A branch throws when the work failed and should be retried.
 */
export async function handleJob(
  env: JobEnv,
  message: JobMessage,
  now: Date = new Date(),
  fetcher?: typeof fetch,
): Promise<JobOutcome> {
  const db = createDb(env.DB)
  const email = {
    apiKey: env.RESEND_API_KEY,
    from: env.EMAIL_FROM,
    origin: env.APP_ORIGIN,
    fetcher,
  }
  switch (message.type) {
    case 'invoice-reminder':
      return outcome(
        (await sendInvoiceReminder(db, email, message.logId, now)) === 'sent',
      )
    case 'quote-reminder':
      return outcome(
        (await sendQuoteReminder(db, email, message.logId)) === 'sent',
      )
    case 'recurring-run': {
      const result = await runRecurringSchedule(
        db,
        email,
        message.scheduleId,
        message.runDate,
        now,
      )
      return outcome(result.status === 'created')
    }
    case 'lead-digest': {
      const result: LeadDigestResult = await sendLeadDigest(
        db,
        email,
        now,
        message.date,
      )
      if (!result.sent && result.reason === 'failed') {
        throw new Error('The lead digest was not sent.')
      }
      return outcome(result.sent)
    }
    case 'lead-push':
      return outcome(
        (await sendLeadPushToDevice(
          db,
          {
            vapidPublicKey: env.VAPID_PUBLIC_KEY,
            vapidPrivateKey: env.VAPID_PRIVATE_KEY,
            origin: env.APP_ORIGIN,
            fetcher,
          },
          message.subscriptionId,
          message.date,
          now,
        )) === 'sent',
      )
    case 'quote-submitted':
      await sendQuoteEmails(db, email, message.quoteId)
      return 'done'
  }
}

/** Seconds to wait before retry number `attempts`: 30, 60, 120. */
export const retryDelay = (attempts: number) =>
  30 * 2 ** Math.max(0, attempts - 1)

/**
 * The queue handler. A message that does not parse is dropped, because a retry
 * cannot fix it. A message whose consumer throws is retried with a delay, and
 * after the last retry the queue moves it to the dead letter queue.
 */
export async function handleQueueBatch(
  batch: MessageBatch<unknown>,
  env: JobEnv,
  now: Date = new Date(),
  fetcher?: typeof fetch,
): Promise<void> {
  for (const message of batch.messages) {
    const parsed = jobMessageSchema.safeParse(message.body)
    if (!parsed.success) {
      console.error('queue: dropped an invalid message', parsed.error.message)
      message.ack()
      continue
    }
    try {
      const result = await handleJob(env, parsed.data, now, fetcher)
      console.log(`queue: ${parsed.data.type} ${result}`)
      message.ack()
    } catch (error) {
      console.error(
        `queue: ${parsed.data.type} failed (attempt ${message.attempts})`,
        error,
      )
      message.retry({ delaySeconds: retryDelay(message.attempts) })
    }
  }
}
