import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApi } from '#/api/app'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { createPublicToken } from '#/lib/id'
import { base64urlEncode, generateVapidKeys } from '#/lib/web-push'
import { listInvoiceEvents } from './invoices'
import { listQuoteEvents } from './quotes'
import {
  recordView,
  sendViewPush,
  viewBeaconSchema,
  viewPushMessage,
} from './views'

let db: Db
let d1: D1Database
let dispose: () => Promise<void>
let vapid: Awaited<ReturnType<typeof generateVapidKeys>>
let clientId: string

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(d1)
  dispose = test.dispose
  vapid = await generateVapidKeys()
})
afterAll(() => dispose())

beforeEach(async () => {
  await db.delete(schema.pushSubscriptions)
  await db.delete(schema.invoices)
  await db.delete(schema.quotes)
  await db.delete(schema.clients)
  const [client] = await db
    .insert(schema.clients)
    .values({ name: 'Jo Perera', company: 'Acme' })
    .returning()
  clientId = client.id
})

let serial = 0

const at = (time: string) => new Date(`2026-12-10T${time}Z`)

async function addInvoice(status: 'draft' | 'sent' | 'paid' = 'sent') {
  const token = createPublicToken()
  const [invoice] = await db
    .insert(schema.invoices)
    .values({
      number: `INV-2026-${String(++serial).padStart(4, '0')}`,
      clientId,
      status,
      issueDate: '2026-12-01',
      dueDate: '2026-12-15',
      currency: 'LKR',
      publicToken: token,
    })
    .returning()
  return { id: invoice.id, number: invoice.number, token }
}

async function addQuote(status: 'new' | 'sent' | 'accepted' = 'sent') {
  const token = createPublicToken()
  const [quote] = await db
    .insert(schema.quotes)
    .values({
      number: `QUO-${String(++serial).padStart(4, '0')}`,
      publicToken: token,
      contactName: 'Sam Silva',
      contactEmail: 'sam@example.test',
      contactCompany: 'Blue Ltd',
      selection: [],
      total: 1000,
      status,
    })
    .returning()
  return { id: quote.id, number: quote.number, token }
}

const invoiceRow = async (id: string) =>
  (await db.select().from(schema.invoices).where(eq(schema.invoices.id, id)))[0]

const viewedEvents = async (id: string) =>
  (await listInvoiceEvents(db, id)).filter((event) => event.type === 'viewed')

async function addDevice(name: string) {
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

const fakePush = (status = 201) => {
  const calls: string[] = []
  const fetcher = (async (url: string) => {
    calls.push(url)
    return new Response(null, { status })
  }) as typeof fetch
  return { calls, fetcher }
}

describe('recordView', () => {
  it('counts the first view and writes one viewed event', async () => {
    const invoice = await addInvoice()
    const view = await recordView(
      db,
      { kind: 'invoice', token: invoice.token },
      at('08:00:00.000'),
    )
    expect(view).toEqual({ kind: 'invoice', id: invoice.id, first: true })
    expect(await invoiceRow(invoice.id)).toMatchObject({
      viewedAt: '2026-12-10T08:00:00.000Z',
      lastViewedAt: '2026-12-10T08:00:00.000Z',
      viewCount: 1,
    })
    const events = await viewedEvents(invoice.id)
    expect(events).toHaveLength(1)
    expect(events[0].createdAt).toBe('2026-12-10T08:00:00.000Z')
  })

  it('counts a repeat within the hour without a new event', async () => {
    const invoice = await addInvoice()
    const token = invoice.token
    await recordView(db, { kind: 'invoice', token }, at('08:00:00.000'))
    const again = await recordView(
      db,
      { kind: 'invoice', token },
      at('08:59:00.000'),
    )
    expect(again).toMatchObject({ first: false })
    expect(await invoiceRow(invoice.id)).toMatchObject({
      viewedAt: '2026-12-10T08:00:00.000Z',
      lastViewedAt: '2026-12-10T08:59:00.000Z',
      viewCount: 2,
    })
    expect(await viewedEvents(invoice.id)).toHaveLength(1)
  })

  it('writes a new event when the previous view is more than an hour old', async () => {
    const invoice = await addInvoice()
    const token = invoice.token
    await recordView(db, { kind: 'invoice', token }, at('08:00:00.000'))
    // Exactly an hour is not more than an hour.
    await recordView(db, { kind: 'invoice', token }, at('09:00:00.000'))
    expect(await viewedEvents(invoice.id)).toHaveLength(1)
    // Measured from the previous view, not the first.
    await recordView(db, { kind: 'invoice', token }, at('10:00:00.001'))
    expect(await viewedEvents(invoice.id)).toHaveLength(2)
    expect(await invoiceRow(invoice.id)).toMatchObject({
      viewedAt: '2026-12-10T08:00:00.000Z',
      lastViewedAt: '2026-12-10T10:00:00.001Z',
      viewCount: 3,
    })
  })

  it('ignores a draft invoice', async () => {
    const invoice = await addInvoice('draft')
    expect(
      await recordView(db, { kind: 'invoice', token: invoice.token }),
    ).toBeNull()
    expect(await invoiceRow(invoice.id)).toMatchObject({
      viewedAt: null,
      viewCount: 0,
    })
    expect(await viewedEvents(invoice.id)).toHaveLength(0)
  })

  it('ignores an unknown or malformed token', async () => {
    const invoice = await addInvoice()
    expect(
      await recordView(db, { kind: 'invoice', token: createPublicToken() }),
    ).toBeNull()
    expect(await recordView(db, { kind: 'invoice', token: 'nope' })).toBeNull()
    // A quote token does not count as an invoice view.
    const quote = await addQuote()
    expect(
      await recordView(db, { kind: 'invoice', token: quote.token }),
    ).toBeNull()
    expect(await invoiceRow(invoice.id)).toMatchObject({ viewCount: 0 })
  })

  it('counts a quote view in a public status only', async () => {
    const sent = await addQuote('sent')
    const view = await recordView(
      db,
      { kind: 'quote', token: sent.token },
      at('08:00:00.000'),
    )
    expect(view).toEqual({ kind: 'quote', id: sent.id, first: true })
    await recordView(
      db,
      { kind: 'quote', token: sent.token },
      at('08:10:00.000'),
    )
    const [row] = await db
      .select()
      .from(schema.quotes)
      .where(eq(schema.quotes.id, sent.id))
    expect(row).toMatchObject({
      viewedAt: '2026-12-10T08:00:00.000Z',
      lastViewedAt: '2026-12-10T08:10:00.000Z',
      viewCount: 2,
    })
    const events = await listQuoteEvents(db, sent.id)
    expect(events.filter((e) => e.type === 'viewed')).toHaveLength(1)

    const unsent = await addQuote('new')
    expect(
      await recordView(db, { kind: 'quote', token: unsent.token }),
    ).toBeNull()
  })
})

describe('viewBeaconSchema', () => {
  it('takes only a kind and a public token', () => {
    const token = createPublicToken()
    expect(viewBeaconSchema.safeParse({ kind: 'quote', token }).success).toBe(
      true,
    )
    expect(viewBeaconSchema.safeParse({ kind: 'lead', token }).success).toBe(
      false,
    )
    expect(
      viewBeaconSchema.safeParse({ kind: 'invoice', token: 'ABC' }).success,
    ).toBe(false)
    expect(
      viewBeaconSchema.safeParse({ kind: 'invoice', token, extra: 1 }).success,
    ).toBe(false)
  })
})

describe('sendViewPush', () => {
  const deps = (fetcher: typeof fetch) => ({
    vapidPublicKey: vapid.publicKey,
    vapidPrivateKey: vapid.privateKey,
    origin: 'https://invoices.example.test',
    fetcher,
  })

  it('pushes only for a first view', async () => {
    await addDevice('one')
    const { calls, fetcher } = fakePush()
    const view = { kind: 'invoice' as const, id: 'x', first: false }
    expect(await sendViewPush(db, view, deps(fetcher))).toMatchObject({
      skipped: 'not_first',
    })
    expect(calls).toHaveLength(0)
  })

  it('stops at the device limit and removes gone devices', async () => {
    const invoice = await addInvoice()
    for (const name of ['a', 'b', 'c']) await addDevice(name)
    const { calls, fetcher } = fakePush(410)
    const view = { kind: 'invoice' as const, id: invoice.id, first: true }
    const result = await sendViewPush(db, view, deps(fetcher), new Date(), 2)
    expect(result).toEqual({ sent: 0, failed: 2, removed: 2 })
    expect(calls).toHaveLength(2)
    expect(await db.select().from(schema.pushSubscriptions)).toHaveLength(1)
  })

  it('needs both VAPID keys', async () => {
    await addDevice('one')
    const { fetcher } = fakePush()
    const view = { kind: 'invoice' as const, id: 'x', first: true }
    expect(
      await sendViewPush(db, view, { ...deps(fetcher), vapidPrivateKey: '' }),
    ).toMatchObject({ skipped: 'not_configured' })
  })
})

describe('POST /api/views', () => {
  const post = async (body: string, fetcher: typeof fetch) => {
    const pending: Promise<unknown>[] = []
    const ctx = {
      waitUntil: (work: Promise<unknown>) => pending.push(work),
      passThroughOnException: () => undefined,
      props: {},
    } as unknown as ExecutionContext
    const response = await createApi({ fetcher }).request(
      '/api/views',
      { method: 'POST', body, headers: { 'Content-Type': 'application/json' } },
      {
        DB: d1,
        VAPID_PUBLIC_KEY: vapid.publicKey,
        VAPID_PRIVATE_KEY: vapid.privateKey,
        APP_ORIGIN: 'https://invoices.example.test',
      } as unknown as Env,
      ctx,
    )
    await Promise.all(pending)
    return response
  }

  it('records a view and pushes once with the invoice number and client', async () => {
    const invoice = await addInvoice()
    await addDevice('phone')
    const { calls, fetcher } = fakePush()
    const body = JSON.stringify({ kind: 'invoice', token: invoice.token })

    const first = await post(body, fetcher)
    expect(first.status).toBe(204)
    expect(calls).toEqual(['https://push.example.test/phone'])
    const second = await post(body, fetcher)
    expect(second.status).toBe(204)
    expect(calls).toHaveLength(1)
    expect(await invoiceRow(invoice.id)).toMatchObject({ viewCount: 2 })
  })

  it('answers 204 for a draft, an unknown token and a bad body', async () => {
    const draft = await addInvoice('draft')
    const { calls, fetcher } = fakePush()
    for (const body of [
      JSON.stringify({ kind: 'invoice', token: draft.token }),
      JSON.stringify({ kind: 'invoice', token: createPublicToken() }),
      JSON.stringify({ kind: 'invoice' }),
      'not json',
    ]) {
      expect((await post(body, fetcher)).status).toBe(204)
    }
    expect(calls).toHaveLength(0)
    expect(await invoiceRow(draft.id)).toMatchObject({ viewCount: 0 })
  })
})

describe('viewPushMessage', () => {
  it('names the invoice and the client company', async () => {
    const invoice = await addInvoice()
    expect(
      await viewPushMessage(db, {
        kind: 'invoice',
        id: invoice.id,
        first: true,
      }),
    ).toEqual({
      title: 'Invoice opened',
      body: `${invoice.number} was opened by Acme`,
      url: `/admin/invoices/${invoice.id}`,
      tag: `view-${invoice.id}`,
    })
    const quote = await addQuote()
    expect(
      await viewPushMessage(db, { kind: 'quote', id: quote.id, first: true }),
    ).toMatchObject({ body: `${quote.number} was opened by Blue Ltd` })
  })
})
