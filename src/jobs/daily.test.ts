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
import { createPublicToken } from '#/lib/id'
import { base64urlEncode, generateVapidKeys } from '#/lib/web-push'
import { runDailyJobs } from './daily'
import { dailyLimits } from './limits'
import { consume, fakeQueue, runDay, tally } from './test-queue'

const DEFAULTS = dailyLimits({})
const MAX_REMINDERS_PER_RUN = DEFAULTS.invoiceReminders
const MAX_PUSH_DEVICES_PER_RUN = DEFAULTS.pushDevices
const MAX_QUOTE_REMINDERS_PER_RUN = DEFAULTS.quoteReminders
const MAX_SCHEDULES_PER_RUN = DEFAULTS.recurring

let db: Db
let d1: D1Database
let dispose: () => Promise<void>
let clientId: string

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(d1)
  dispose = test.dispose
})

afterAll(() => dispose())

beforeEach(async () => {
  await db.delete(schema.emailLog)
  await db.delete(schema.recurringSchedules)
  await db.delete(schema.quotes)
  await db.delete(schema.leads)
  await db.delete(schema.pushSubscriptions)
  await db.delete(schema.invoices)
  await db.delete(schema.clients)
  const [client] = await db
    .insert(schema.clients)
    .values({ name: 'Acme' })
    .returning()
  clientId = client.id
})

const now = new Date('2026-06-15T03:30:00Z')

const env = () => ({
  DB: d1,
  RESEND_API_KEY: 're_test',
  EMAIL_FROM: 'Invoices <invoices@example.test>',
  APP_ORIGIN: 'https://invoices.example.test',
})

// Runs the cron, then each queued message in its own consumer call.
const run = async (
  base: ReturnType<typeof env>,
  when: Date,
  fetcher?: typeof fetch,
) => {
  const day = await runDay(base, when, fetcher)
  return {
    ...day.result,
    day,
    leadDigestSent: tally(day, 'lead-digest').done === 1,
  }
}

const addInvoice = async (
  number: string,
  status: (typeof schema.invoices.$inferInsert)['status'],
  dueDate: string,
) => {
  const [row] = await db
    .insert(schema.invoices)
    .values({
      number,
      clientId,
      status,
      issueDate: '2026-06-01',
      dueDate,
      currency: 'LKR',
    })
    .returning()
  return row.id
}

const statusOf = async (id: string) =>
  (
    await db
      .select({ status: schema.invoices.status })
      .from(schema.invoices)
      .where(eq(schema.invoices.id, id))
  )[0].status

const eventsOf = async (invoiceId: string) =>
  (
    await db
      .select()
      .from(schema.invoiceEvents)
      .where(eq(schema.invoiceEvents.invoiceId, invoiceId))
  ).map((event) => [event.type, event.detail])

describe('runDailyJobs', () => {
  it('marks only sent invoices due before today as overdue', async () => {
    const late = await addInvoice('A-1', 'sent', '2026-06-14')
    const upcoming = await addInvoice('A-2', 'sent', '2026-06-16')

    const result = await run(env(), now)

    expect(result.markedOverdue).toBe(1)
    expect(await statusOf(late)).toBe('overdue')
    expect(await statusOf(upcoming)).toBe('sent')
    expect(await eventsOf(late)).toEqual([['overdue', 'Due 2026-06-14']])
    expect(await eventsOf(upcoming)).toEqual([])
  })

  it('leaves invoices due today untouched', async () => {
    const dueToday = await addInvoice('A-1', 'sent', '2026-06-15')
    await run(env(), now)
    expect(await statusOf(dueToday)).toBe('sent')
  })

  // 19:00 UTC on the 14th is 00:30 on the 15th in Colombo, 20:00 in London.
  it.each([
    ['Asia/Colombo', 'overdue'],
    ['Europe/London', 'sent'],
  ])('takes today from the %s calendar', async (timeZone, status) => {
    await db
      .insert(schema.settings)
      .values({ id: 'main', businessName: 'Acme Studio', timeZone })
    const due = await addInvoice('A-1', 'sent', '2026-06-14')

    await run(env(), new Date('2026-06-14T19:00:00Z'))

    expect(await statusOf(due)).toBe(status)
    await db.delete(schema.settings)
  })

  it('ignores draft, paid and void invoices', async () => {
    const ids = [
      await addInvoice('A-1', 'draft', '2026-06-01'),
      await addInvoice('A-2', 'paid', '2026-06-01'),
      await addInvoice('A-3', 'void', '2026-06-01'),
    ]
    const result = await run(env(), now)
    expect(result.markedOverdue).toBe(0)
    expect(await Promise.all(ids.map(statusOf))).toEqual([
      'draft',
      'paid',
      'void',
    ])
  })

  it('expires sent quotes whose validity date has passed', async () => {
    await db.delete(schema.quotes)
    const quote = (valid: string, status: 'sent' | 'new') => ({
      contactName: 'Jo',
      contactEmail: 'jo@example.com',
      selection: [],
      total: 100,
      status,
      validUntil: valid,
    })
    const [lapsed, open, unsent] = await db
      .insert(schema.quotes)
      .values([
        quote('2026-06-14', 'sent'),
        quote('2026-06-15', 'sent'),
        quote('2026-06-01', 'new'),
      ])
      .returning({ id: schema.quotes.id })
    const result = await run(env(), now)
    expect(result.quotesExpired).toBe(1)
    const status = async (id: string) =>
      (await db.select().from(schema.quotes).where(eq(schema.quotes.id, id)))[0]
        .status
    expect(await status(lapsed.id)).toBe('expired')
    expect(await status(open.id)).toBe('sent')
    expect(await status(unsent.id)).toBe('new')
    await db.delete(schema.quotes)
  })

  it('changes nothing on a second run', async () => {
    await addInvoice('A-1', 'sent', '2026-06-14')
    expect((await run(env(), now)).markedOverdue).toBe(1)
    expect((await run(env(), now)).markedOverdue).toBe(0)
  })

  it('logs each failed step and rejects when every step fails', async () => {
    const failure = new Error('database unavailable')
    const broken = {
      ...env(),
      DB: {
        prepare: () => {
          throw failure
        },
        batch: () => Promise.reject(failure),
      } as unknown as D1Database,
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const job = runDailyJobs({ ...broken, JOBS: fakeQueue().queue }, now)
    await expect(job).rejects.toThrow(AggregateError)
    await expect(job).rejects.toThrow(/^8 steps failed: overdue, /)
    expect(spy).toHaveBeenCalledWith('daily: overdue failed', failure)
    expect(spy).toHaveBeenCalledWith(
      'daily: recurring invoices failed',
      failure,
    )
    expect(spy).toHaveBeenCalledWith(
      'daily: job failed',
      expect.any(AggregateError),
    )
    spy.mockRestore()
  })

  it('runs the later steps when one fails and still rejects', async () => {
    const failure = new Error('quotes table locked')
    const failing = new Proxy(d1, {
      get(target, prop) {
        if (prop === 'batch') {
          return (statements: D1PreparedStatement[]) => target.batch(statements)
        }
        if (prop !== 'prepare') return Reflect.get(target, prop)
        return (query: string) => {
          if (query.startsWith('update "quotes" set "status"')) throw failure
          return target.prepare(query)
        }
      },
    })
    await db.delete(schema.settings)
    await db.insert(schema.settings).values({
      id: 'main',
      businessName: 'Studio',
      currency: 'LKR',
      sendReminders: true,
    })
    await db
      .update(schema.clients)
      .set({ email: 'client@example.test' })
      .where(eq(schema.clients.id, clientId))
    const late = await addInvoice('A-1', 'sent', '2026-06-10')
    await db
      .update(schema.invoices)
      .set({ publicToken: 'a'.repeat(32) })
      .where(eq(schema.invoices.id, late))
    await db.insert(schema.recurringSchedules).values({
      clientId,
      interval: 'monthly',
      nextRunDate: '2026-06-15',
      items: [{ description: 'Hosting', quantity: 1, unitPrice: 1000 }],
    })
    const fetcher = (async () => Response.json({ id: 're_1' })) as typeof fetch
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const queue = fakeQueue()
    await expect(
      runDailyJobs({ ...env(), DB: failing, JOBS: queue.queue }, now, fetcher),
    ).rejects.toBe(failure)
    // The steps that ran queued their work. The consumers do not touch quotes.
    for (const message of queue.messages) {
      await consume(env(), message, now, fetcher)
    }

    expect(spy).toHaveBeenCalledWith('daily: quote expiry failed', failure)
    expect(spy).toHaveBeenCalledWith('daily: job failed', failure)
    spy.mockRestore()
    expect(await statusOf(late)).toBe('overdue')
    const logs = await db.select().from(schema.emailLog)
    expect(logs).toMatchObject([{ invoiceId: late, status: 'sent' }])
    expect(await db.select().from(schema.invoices)).toHaveLength(2)
  })
})

describe('lead digest', () => {
  type Sent = { to: string[]; subject: string; text: string }

  const fakeResend = () => {
    const sent: Sent[] = []
    const fetcher = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      sent.push({ to: body.to, subject: body.subject, text: body.text })
      return Response.json({ id: `re_${sent.length}` })
    }) as typeof fetch
    return { sent, fetcher }
  }

  const setDigest = async (on: boolean) => {
    await db.delete(schema.settings)
    await db.insert(schema.settings).values({
      id: 'main',
      businessName: 'Studio',
      email: 'owner@example.test',
      currency: 'LKR',
      sendLeadDigest: on,
    })
  }

  const addLead = (
    handle: string,
    status: (typeof schema.leads.$inferInsert)['status'],
    nextActionOn: string | null,
  ) =>
    db.insert(schema.leads).values({
      platform: 'instagram',
      handle,
      profileUrl: `https://www.instagram.com/${handle}/`,
      profileKey: `instagram:${handle}`,
      status,
      nextActionOn,
    })

  beforeEach(async () => {
    await db.delete(schema.emailLog)
    await db.delete(schema.leads)
    await setDigest(true)
  })

  it('sends one digest with the right counts and handles', async () => {
    await addLead('first_a', 'saved', '2026-06-15')
    await addLead('first_b', 'saved', '2026-06-10')
    await addLead('check_a', 'messaged', '2026-06-15')
    await addLead('later', 'saved', '2026-06-16')
    await addLead('done', 'won', null)
    const { sent, fetcher } = fakeResend()

    const result = await run(env(), now, fetcher)

    expect(result.leadDigestSent).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toEqual(['owner@example.test'])
    expect(sent[0].subject).toBe('3 leads due today')
    expect(sent[0].text).toContain('Send first message (2)')
    expect(sent[0].text).toContain('Check if they saw it (1)')
    expect(sent[0].text).not.toContain('Follow up')
    expect(sent[0].text).toContain('first_a')
    expect(sent[0].text).toContain('first_b')
    expect(sent[0].text).toContain('check_a')
    expect(sent[0].text).not.toContain('later')
    expect(sent[0].text).toContain('https://invoices.example.test/admin/leads')
    const logged = await db.select().from(schema.emailLog)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatchObject({ type: 'lead_digest', status: 'sent' })
  })

  it('lists at most 10 handles per group and counts the rest', async () => {
    for (let i = 0; i < 12; i++)
      await addLead(`lead_${i}`, 'saved', '2026-06-15')
    const { sent, fetcher } = fakeResend()
    await run(env(), now, fetcher)
    expect(sent[0].text).toContain('Send first message (12)')
    expect(sent[0].text).toContain('and 2 more')
    expect(sent[0].text.match(/lead_\d+/g)).toHaveLength(10)
  })

  it('sends nothing the second time on the same day', async () => {
    await addLead('first_a', 'saved', '2026-06-15')
    const { sent, fetcher } = fakeResend()
    expect((await run(env(), now, fetcher)).leadDigestSent).toBe(true)
    expect((await run(env(), now, fetcher)).leadDigestSent).toBe(false)
    expect(sent).toHaveLength(1)
  })

  it('sends again the next day', async () => {
    await addLead('first_a', 'saved', '2026-06-15')
    const { sent, fetcher } = fakeResend()
    await run(env(), now, fetcher)
    await run(env(), new Date('2026-06-16T03:30:00Z'), fetcher)
    expect(sent).toHaveLength(2)
  })

  it('sends nothing when no lead is due', async () => {
    await addLead('later', 'saved', '2026-06-16')
    await addLead('done', 'closed', null)
    const { sent, fetcher } = fakeResend()
    expect((await run(env(), now, fetcher)).leadDigestSent).toBe(false)
    expect(sent).toHaveLength(0)
    expect(await db.select().from(schema.emailLog)).toHaveLength(0)
  })

  it('sends nothing when the switch is off', async () => {
    await setDigest(false)
    await addLead('first_a', 'saved', '2026-06-15')
    const { sent, fetcher } = fakeResend()
    expect((await run(env(), now, fetcher)).leadDigestSent).toBe(false)
    expect(sent).toHaveLength(0)
  })

  it('retries after a failed send but not after a sent one', async () => {
    await addLead('first_a', 'saved', '2026-06-15')
    const failing = (async () =>
      Response.json({ message: 'rejected' }, { status: 422 })) as typeof fetch
    expect((await run(env(), now, failing)).leadDigestSent).toBe(false)
    const { sent, fetcher } = fakeResend()
    expect((await run(env(), now, fetcher)).leadDigestSent).toBe(true)
    expect(sent).toHaveLength(1)
    const statuses = (await db.select().from(schema.emailLog)).map(
      (r) => r.status,
    )
    expect(statuses.sort()).toEqual(['failed', 'sent'])
  })
})

describe('free plan budget', () => {
  const LIMIT = 50

  // Counts what the Workers Free plan counts: each statement run is one D1
  // query, and a batch is one query however many statements it holds.
  const countingD1 = (real: D1Database) => {
    const counter = { queries: 0 }
    const unwrap = new WeakMap<object, D1PreparedStatement>()
    const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
      const proxy = new Proxy(statement, {
        get(target, prop) {
          if (prop === 'bind') {
            return (...values: unknown[]) => wrap(target.bind(...values))
          }
          if (
            prop === 'run' ||
            prop === 'all' ||
            prop === 'first' ||
            prop === 'raw'
          ) {
            return (...args: unknown[]) => {
              counter.queries++
              return (target[prop] as (...a: unknown[]) => unknown)(...args)
            }
          }
          const value = Reflect.get(target, prop)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
      unwrap.set(proxy, statement)
      return proxy
    }
    const d1 = {
      prepare: (query: string) => wrap(real.prepare(query)),
      batch: (statements: D1PreparedStatement[]) => {
        counter.queries++
        return real.batch(statements.map((s) => unwrap.get(s) ?? s))
      },
    } as unknown as D1Database
    return { d1, counter }
  }

  const countingFetch = () => {
    const counter = { fetches: 0 }
    const fetcher = (async (input: RequestInfo | URL) => {
      counter.fetches++
      const url = String(input instanceof Request ? input.url : input)
      if (url.startsWith('https://api.frankfurter.dev/')) {
        return Response.json([
          { quote: 'USD', rate: 0.0033 },
          { quote: 'EUR', rate: 0.003 },
        ])
      }
      if (url.startsWith('https://push.example.test/')) {
        return new Response(null, { status: 201 })
      }
      return Response.json({ id: `re_${counter.fetches}` })
    }) as typeof fetch
    return { fetcher, counter }
  }

  const addDevice = async (name: string) => {
    const pair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    )
    await db.insert(schema.pushSubscriptions).values({
      endpoint: `https://push.example.test/${name}`,
      p256dh: base64urlEncode(
        new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
      ),
      auth: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
    })
  }

  // Backlog beyond each cap, small enough for one more run to clear.
  const EXTRA = Math.min(2, MAX_SCHEDULES_PER_RUN)

  const fillEveryStep = async () => {
    await db.delete(schema.settings)
    await db.insert(schema.settings).values({
      id: 'main',
      businessName: 'Studio',
      email: 'owner@example.test',
      currency: 'LKR',
      approvedCurrencies: ['LKR', 'USD', 'EUR'],
      sendReminders: true,
      sendLeadDigest: true,
    })

    for (let i = 0; i < 40; i++) {
      await db.insert(schema.quotes).values({
        contactName: 'Old',
        contactEmail: 'old@example.test',
        selection: [],
        total: 100,
        status: 'sent',
        validUntil: '2026-06-01',
      })
    }
    for (let i = 0; i < MAX_QUOTE_REMINDERS_PER_RUN + EXTRA; i++) {
      await db.insert(schema.quotes).values({
        contactName: 'Jo',
        contactEmail: `quote${i}@example.test`,
        selection: [],
        total: 100,
        status: 'sent',
        validUntil: '2026-06-17',
        sentAt: '2026-05-18T00:00:00.000Z',
        publicToken: createPublicToken(),
      })
    }

    for (let i = 0; i < 3; i++) {
      await db.insert(schema.leads).values({
        platform: 'instagram',
        handle: `lead_${i}`,
        profileUrl: `https://www.instagram.com/lead_${i}/`,
        profileKey: `instagram:lead_${i}`,
        status: 'saved',
        nextActionOn: '2026-06-15',
      })
    }
    for (let i = 0; i < MAX_PUSH_DEVICES_PER_RUN + EXTRA; i++) {
      await addDevice(`device${i}`)
    }

    for (let i = 0; i < MAX_REMINDERS_PER_RUN + EXTRA; i++) {
      const [client] = await db
        .insert(schema.clients)
        .values({ name: `C${i}`, email: `invoice${i}@example.test` })
        .returning()
      const [invoice] = await db
        .insert(schema.invoices)
        .values({
          number: `R-${i}`,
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
    }

    await db
      .update(schema.clients)
      .set({ email: 'client@example.test' })
      .where(eq(schema.clients.id, clientId))
    for (let i = 0; i < MAX_SCHEDULES_PER_RUN + EXTRA; i++) {
      await db.insert(schema.recurringSchedules).values({
        clientId,
        interval: 'monthly',
        nextRunDate: '2026-06-15',
        autoSend: true,
        items: [
          { description: 'Hosting', quantity: 2, unitPrice: 150000 },
          { description: 'Domain', quantity: 1, unitPrice: 50000 },
        ],
      })
    }
  }

  it('queues every cap in one cheap invocation and runs each message within the budget', async () => {
    await fillEveryStep()
    const vapid = await generateVapidKeys()
    const { d1: counted, counter } = countingD1(d1)
    const queue = fakeQueue()
    const dailyEnv = {
      ...env(),
      DB: counted,
      JOBS: queue.queue,
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
    }

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const resend = countingFetch()
    const first = await runDailyJobs(dailyEnv, now, resend.fetcher)

    expect(first.quotesExpired).toBe(40)
    expect(first.queued).toEqual({
      'invoice-reminder': MAX_REMINDERS_PER_RUN,
      'quote-reminder': MAX_QUOTE_REMINDERS_PER_RUN,
      'recurring-run': MAX_SCHEDULES_PER_RUN,
      'lead-digest': 1,
      'lead-push': MAX_PUSH_DEVICES_PER_RUN,
      'quote-submitted': 0,
    })
    // The cron itself sends nothing, apart from the exchange rates.
    expect(counter.queries).toBeLessThanOrEqual(20)
    expect(resend.counter.fetches).toBe(1)
    expect(Math.max(...queue.batches)).toBeLessThanOrEqual(100)
    expect(1 + queue.batches.length).toBeLessThanOrEqual(LIMIT)

    // Each message is its own invocation with its own budget.
    let mostQueries = 0
    let mostFetches = 0
    const totals = { done: 0, failed: 0 }
    for (const message of queue.messages.splice(0)) {
      counter.queries = 0
      resend.counter.fetches = 0
      const outcome = await consume(dailyEnv, message, now, resend.fetcher)
      mostQueries = Math.max(mostQueries, counter.queries)
      mostFetches = Math.max(mostFetches, resend.counter.fetches)
      if (outcome.status === 'done') totals.done++
      if (outcome.status === 'failed') totals.failed++
    }
    expect(totals).toEqual({
      done:
        MAX_REMINDERS_PER_RUN +
        MAX_QUOTE_REMINDERS_PER_RUN +
        MAX_SCHEDULES_PER_RUN +
        MAX_PUSH_DEVICES_PER_RUN +
        1,
      failed: 0,
    })
    expect(mostQueries).toBeLessThanOrEqual(LIMIT)
    expect(mostFetches).toBeLessThanOrEqual(LIMIT)

    // The backlog beyond each cap goes out on the next run.
    const again = await run(
      { ...dailyEnv, DB: d1 },
      now,
      countingFetch().fetcher,
    )
    expect(tally(again.day, 'invoice-reminder')).toMatchObject({
      queued: EXTRA,
      done: EXTRA,
    })
    expect(tally(again.day, 'quote-reminder')).toMatchObject({
      queued: EXTRA,
      done: EXTRA,
    })
    expect(tally(again.day, 'lead-push')).toMatchObject({
      queued: EXTRA,
      done: EXTRA,
    })
    expect(tally(again.day, 'recurring-run')).toMatchObject({
      queued: EXTRA,
      done: EXTRA,
    })
    // The digest was already sent today, so its consumer does nothing.
    expect(tally(again.day, 'lead-digest')).toMatchObject({ skipped: 1 })
    spy.mockRestore()
    // About 200 D1 writes. Miniflare 5 needs about 5.6 s for them, over
    // vitest's 5 s default.
  }, 20_000)
})
