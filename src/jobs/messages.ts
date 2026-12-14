import { z } from 'zod'

const id = z.string().regex(/^[a-z][a-z0-9]{23}$/)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/**
 * What a queue message can ask for. Each message is one piece of work, so it
 * gets its own CPU time and subrequest budget in the consumer invocation.
 */
export const jobMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('invoice-reminder'), logId: id }),
  z.object({ type: z.literal('quote-reminder'), logId: id }),
  z.object({
    type: z.literal('recurring-run'),
    scheduleId: id,
    runDate: date,
  }),
  z.object({ type: z.literal('lead-digest'), date }),
  z.object({
    type: z.literal('lead-push'),
    subscriptionId: id,
    date,
  }),
  z.object({ type: z.literal('quote-submitted'), quoteId: id }),
])

export type JobMessage = z.infer<typeof jobMessageSchema>
export type JobType = JobMessage['type']

export const JOB_TYPES = jobMessageSchema.options.map(
  (option) => option.shape.type.value,
) as JobType[]

/** The part of a Queue binding that producers use. */
export type JobQueue = Pick<Queue<unknown>, 'send' | 'sendBatch'>

/** Queues accept at most 100 messages per `sendBatch` call. */
export const SEND_BATCH_SIZE = 100

export interface EnqueueResult {
  queued: JobMessage[]
  /** Messages in a chunk that `sendBatch` rejected. */
  failed: { messages: JobMessage[]; error: unknown }[]
}

/** Sends the messages in chunks of 100. A rejected chunk does not stop the rest. */
export async function enqueue(
  queue: JobQueue,
  messages: JobMessage[],
): Promise<EnqueueResult> {
  const result: EnqueueResult = { queued: [], failed: [] }
  for (let i = 0; i < messages.length; i += SEND_BATCH_SIZE) {
    const chunk = messages.slice(i, i + SEND_BATCH_SIZE)
    try {
      await queue.sendBatch(chunk.map((body) => ({ body })))
      result.queued.push(...chunk)
    } catch (error) {
      console.error('queue: sendBatch failed', error)
      result.failed.push({ messages: chunk, error })
    }
  }
  return result
}

/**
 * Queues the two emails of a new quote request. The quote is already saved, so
 * a queue error is logged and the request still succeeds.
 */
export async function queueQuoteEmails(
  queue: JobQueue,
  quoteId: string,
): Promise<void> {
  try {
    await queue.send({ type: 'quote-submitted', quoteId } satisfies JobMessage)
  } catch (error) {
    console.error('queue: could not queue the quote emails', error)
  }
}
