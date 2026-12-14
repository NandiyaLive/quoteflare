import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { eq } from 'drizzle-orm'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { createId, createPublicToken } from '#/lib/id'
import { handleQueueBatch, retryDelay } from './consumer'
import { runDailyJobs } from './daily'
import {
  enqueue,
  jobMessageSchema,
  queueQuoteEmails,
  type JobMessage,
} from './messages'
import { consume, fakeQueue, runDay, tally } from './test-queue'

let db: Db
let d1: D1Database
let dispose: () => Promise<void>

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(d1)
  dispose = test.dispose
})
afterAll(() => dispose())

const now = new Date('2026-06-15T03:30:00Z')
const env = () => ({
  DB: d1,
  RESEND_API_KEY: 're_test',
  EMAIL_FROM: 'Invoices <invoices@example.test>',
  APP_ORIGIN: 'https://invoices.example.test',
})

type Sent = { to: string[]; subject: string; key: string }
function fakeResend(options: { fail?: boolean } = {}) {
  const sent: Sent[] = []
  const fetcher = (async (_url: string, init: RequestInit) => {
    if (options.fail) {
      return Response.json({ message: 'rejected' }, { status: 422 })
    }
    const body = JSON.parse(String(init.body))
    const key = (init.headers as Record<string, string>)['Idempotency-Key']
    sent.push({ to: body.to, subject: body.subject, key })
    return Response.json({ id: `re_${sent.length}` })
  }) as typeof fetch
  return { sent, fetcher }
}

let clientId: string

beforeEach(async () => {
  await db.delete(schema.emailLog)
  await db.delete(schema.recurringSchedules)
  await db.delete(schema.invoiceItems)
  await db.delete(schema.invoices)
  await db.delete(schema.quotes)
  await db.delete(schema.clients)
  await db.delete(schema.settings)
  await db.insert(schema.settings).values({
    id: 'main',
    businessName: 'Studio',
    email: 'owner@example.test',
    currency: 'LKR',
    sendReminders: true,
    sendLeadDigest: false,
    paymentTermDays: 30,
  })
  const [client] = await db
    .insert(schema.clients)
    .values({ name: 'Acme', email: 'client@example.test' })
    .returning()
  clientId = client.id
})

let counter = 0
async function addDueInvoice() {
  const [client] = await db
    .insert(schema.clients)
    .values({ name: `C${counter}`, email: `c${counter}@example.test` })
    .returning()
  const [invoice] = await db
    .insert(schema.invoices)
    .values({
      number: `Q-${++counter}`,
      clientId: client.id,
      status: 'sent',
      issueDate: '2026-06-01',
      dueDate: '2026-06-17',
      currency: 'LKR',
      publicToken: createPublicToken(),
    })
    .returning()
  await db.insert(schema.invoiceItems).values({
    invoiceId: invoice.id,
    description: 'Work',
    quantity: 1,
    unitPrice: 10000,
  })
  return invoice
}

const addSchedule = () =>
  db.insert(schema.recurringSchedules).values({
    clientId,
    interval: 'monthly',
    nextRunDate: '2026-06-15',
    items: [{ description: 'Hosting', quantity: 1, unitPrice: 1000 }],
  })

describe('the daily run', () => {
  it('queues 25 reminders and 5 schedules as 30 messages, one piece of work each', async () => {
    for (let i = 0; i < 25; i++) await addDueInvoice()
    for (let i = 0; i < 5; i++) await addSchedule()
    const resend = fakeResend()
    const queue = fakeQueue()

    const result = await runDailyJobs({ ...env(), JOBS: queue.queue }, now)

    expect(queue.messages).toHaveLength(30)
    expect(result.queued).toMatchObject({
      'invoice-reminder': 25,
      'recurring-run': 5,
    })
    // The cron wrote the log rows but sent nothing and created nothing.
    const logs = await db.select().from(schema.emailLog)
    expect(logs).toHaveLength(25)
    expect(new Set(logs.map((l) => l.status))).toEqual(new Set(['pending']))
    expect(await db.select().from(schema.invoices)).toHaveLength(25)

    for (const message of queue.messages) {
      const before = resend.sent.length
      const invoicesBefore = (await db.select().from(schema.invoices)).length
      const outcome = await consume(env(), message, now, resend.fetcher)
      expect(outcome.status).toBe('done')
      if (message.type === 'invoice-reminder') {
        expect(resend.sent.length - before).toBe(1)
      } else {
        expect(resend.sent.length - before).toBe(0)
        expect(
          (await db.select().from(schema.invoices)).length - invoicesBefore,
        ).toBe(1)
      }
    }
    expect(resend.sent).toHaveLength(25)
    expect(await db.select().from(schema.invoices)).toHaveLength(30)
  })

  it('sends one email and creates one invoice when a message is delivered twice', async () => {
    await addDueInvoice()
    await addSchedule()
    const resend = fakeResend()
    const day = await runDay(env(), now, resend.fetcher)
    expect(tally(day, 'invoice-reminder').done).toBe(1)
    expect(tally(day, 'recurring-run').done).toBe(1)
    const invoicesAfter = (await db.select().from(schema.invoices)).length

    for (const message of day.messages) {
      expect((await consume(env(), message, now, resend.fetcher)).status).toBe(
        'skipped',
      )
    }
    expect(resend.sent).toHaveLength(1)
    expect(await db.select().from(schema.invoices)).toHaveLength(invoicesAfter)
  })

  it('uses the log row ID as the idempotency key', async () => {
    await addDueInvoice()
    const resend = fakeResend()
    const day = await runDay(env(), now, resend.fetcher)
    const [log] = await db.select().from(schema.emailLog)
    expect(day.messages).toEqual([{ type: 'invoice-reminder', logId: log.id }])
    expect(resend.sent[0].key).toBe(log.id)
  })

  it('marks log rows failed when the queue refuses the messages', async () => {
    await addDueInvoice()
    await addDueInvoice()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const queue = fakeQueue({ failSends: true })

    await expect(
      runDailyJobs({ ...env(), JOBS: queue.queue }, now),
    ).rejects.toThrow(/could not be queued/)
    spy.mockRestore()

    const logs = await db.select().from(schema.emailLog)
    expect(logs.map((l) => l.status)).toEqual(['failed', 'failed'])
    // A failed row does not block the next run.
    const next = await runDay(env(), now, fakeResend().fetcher)
    expect(tally(next, 'invoice-reminder').done).toBe(2)
  })
})

describe('the queue handler', () => {
  const batchOf = (body: unknown, attempts = 1) => {
    const message = {
      id: createId(),
      timestamp: new Date(),
      body,
      attempts,
      ack: vi.fn(),
      retry: vi.fn(),
    }
    const batch = {
      queue: 'quoteflare-jobs',
      messages: [message],
      ackAll: vi.fn(),
      retryAll: vi.fn(),
    } as unknown as MessageBatch<unknown>
    return { batch, message }
  }

  it('retries a consumer that throws and leaves its log row failed', async () => {
    await addDueInvoice()
    const queue = fakeQueue()
    await runDailyJobs({ ...env(), JOBS: queue.queue }, now)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = fakeResend({ fail: true })

    const { batch, message } = batchOf(queue.messages[0], 2)
    await handleQueueBatch(batch, env(), now, failing.fetcher)
    spy.mockRestore()

    expect(message.ack).not.toHaveBeenCalled()
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: retryDelay(2) })
    const [log] = await db.select().from(schema.emailLog)
    expect(log.status).toBe('failed')
    expect(log.error).toContain('rejected')

    // The retry sends the email once Resend accepts it.
    const working = fakeResend()
    const again = batchOf(queue.messages[0], 3)
    await handleQueueBatch(again.batch, env(), now, working.fetcher)
    expect(again.message.ack).toHaveBeenCalled()
    expect(working.sent).toHaveLength(1)
    const [after] = await db.select().from(schema.emailLog)
    expect(after.status).toBe('sent')
  })

  it('acknowledges a message that does not parse without retrying it', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { batch, message } = batchOf({ type: 'nope' })
    await handleQueueBatch(batch, env(), now)
    spy.mockRestore()
    expect(message.ack).toHaveBeenCalled()
    expect(message.retry).not.toHaveBeenCalled()
  })

  it('backs off 30, 60 and 120 seconds', () => {
    expect([1, 2, 3].map(retryDelay)).toEqual([30, 60, 120])
  })
})

describe('quote submitted messages', () => {
  it('sends the two emails once, however often the message arrives', async () => {
    const [quote] = await db
      .insert(schema.quotes)
      .values({
        contactName: 'Jo',
        contactEmail: 'jo@example.com',
        selection: [],
        total: 100,
      })
      .returning()
    const resend = fakeResend()
    const message: JobMessage = { type: 'quote-submitted', quoteId: quote.id }

    expect((await consume(env(), message, now, resend.fetcher)).status).toBe(
      'done',
    )
    await consume(env(), message, now, resend.fetcher)

    expect(resend.sent.map((m) => m.to[0])).toEqual([
      'jo@example.com',
      'owner@example.test',
    ])
    const logs = await db
      .select()
      .from(schema.emailLog)
      .where(eq(schema.emailLog.quoteId, quote.id))
    expect(logs).toHaveLength(2)
  })

  it('does not fail the request when the queue is down', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const queue = fakeQueue({ failSends: true })
    await expect(
      queueQuoteEmails(queue.queue, createId()),
    ).resolves.toBeUndefined()
    spy.mockRestore()
  })
})

describe('messages', () => {
  it('parses each type and rejects a malformed one', () => {
    const id = createId()
    const valid: JobMessage[] = [
      { type: 'invoice-reminder', logId: id },
      { type: 'quote-reminder', logId: id },
      { type: 'recurring-run', scheduleId: id, runDate: '2026-06-15' },
      { type: 'lead-digest', date: '2026-06-15' },
      { type: 'lead-push', subscriptionId: id, date: '2026-06-15' },
      { type: 'quote-submitted', quoteId: id },
    ]
    for (const message of valid) {
      expect(jobMessageSchema.parse(message)).toEqual(message)
    }
    expect(
      jobMessageSchema.safeParse({ type: 'lead-digest', date: 'today' })
        .success,
    ).toBe(false)
    expect(
      jobMessageSchema.safeParse({ type: 'invoice-reminder' }).success,
    ).toBe(false)
  })

  it('sends in chunks of 100 and keeps going after a rejected chunk', async () => {
    const messages: JobMessage[] = Array.from({ length: 230 }, () => ({
      type: 'invoice-reminder',
      logId: createId(),
    }))
    const sizes: number[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const queue = {
      send: vi.fn(),
      sendBatch: vi.fn(async (batch: Iterable<unknown>) => {
        const size = [...batch].length
        sizes.push(size)
        if (sizes.length === 2) throw new Error('rejected')
      }),
    }
    const result = await enqueue(queue as never, messages)
    spy.mockRestore()
    expect(sizes).toEqual([100, 100, 30])
    expect(result.queued).toHaveLength(130)
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0].messages).toHaveLength(100)
  })
})
