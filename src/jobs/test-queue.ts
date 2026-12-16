import { runDailyJobs, type DailyEnv, type DailyJobResult } from './daily'
import { handleJob, type JobEnv, type JobOutcome } from './consumer'
import type { JobMessage, JobQueue, JobType } from './messages'

/** A queue that keeps what it was sent, for tests. */
export function fakeQueue(options: { failSends?: boolean } = {}) {
  const messages: JobMessage[] = []
  const batches: number[] = []
  const queue: JobQueue = {
    async send(body) {
      if (options.failSends) throw new Error('queue down')
      messages.push(body as JobMessage)
      return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } }
    },
    async sendBatch(batch) {
      if (options.failSends) throw new Error('queue down')
      const items = [...batch]
      batches.push(items.length)
      for (const item of items) messages.push(item.body as JobMessage)
      return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } }
    },
  }
  return { queue, messages, batches }
}

export type Outcome = {
  message: JobMessage
  status: JobOutcome | 'failed'
  error?: unknown
}

export interface Day {
  result: DailyJobResult
  messages: JobMessage[]
  outcomes: Outcome[]
}

/** Runs one message the way the queue handler does, without the retry. */
export async function consume(
  env: JobEnv,
  message: JobMessage,
  now: Date,
  fetcher?: typeof fetch,
): Promise<Outcome> {
  try {
    return { message, status: await handleJob(env, message, now, fetcher) }
  } catch (error) {
    return { message, status: 'failed', error }
  }
}

/**
 * Runs the daily job, then every message it queued, each as its own consumer
 * call. `done` is the count that did their work, `failed` the count that threw.
 */
export async function runDay(
  env: JobEnv & Omit<DailyEnv, 'JOBS'>,
  now: Date,
  fetcher?: typeof fetch,
): Promise<Day> {
  const { queue, messages } = fakeQueue()
  const result = await runDailyJobs({ ...env, JOBS: queue }, now, fetcher)
  const outcomes: Outcome[] = []
  for (const message of messages) {
    outcomes.push(await consume(env, message, now, fetcher))
  }
  return { result, messages, outcomes }
}

export const tally = (day: Day, type: JobType) => {
  const own = day.outcomes.filter((o) => o.message.type === type)
  return {
    queued: own.length,
    done: own.filter((o) => o.status === 'done').length,
    skipped: own.filter((o) => o.status === 'skipped').length,
    failed: own.filter((o) => o.status === 'failed').length,
  }
}
