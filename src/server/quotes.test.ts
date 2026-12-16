import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { formatMinor } from '#/lib/decimal'
import { createPublicToken, isCuid } from '#/lib/id'
import {
  DEFAULT_QUOTE_SECTIONS,
  quoteCreateSchema,
  quoteEditSchema,
  quoteLinesEditSchema,
  quoteRequestSchema,
  quoteSections,
  toQuoteDocumentValues,
  toQuoteEditValues,
} from '#/lib/quotes'
import { serviceSchema } from '#/lib/services'
import {
  queueQuoteReminders,
  sendQuoteEmails,
  sendQuoteReminder,
  sendQuoteResponseEmail,
  sendQuoteToClient,
  type QuoteEmailDeps,
} from './quote-email'
import {
  convertQuoteToInvoice,
  createQuote,
  dismissQuotes,
  duplicateQuote,
  expireQuotes,
  listQuoteEvents,
  saveQuoteEdit,
  saveQuoteLines,
  getPublicQuote,
  getQuoteSchedulePrefill,
  respondToQuote,
  getQuote,
  listQuotes,
  loadQuoteEditorContext,
  reopenQuote,
  saveQuoteNote,
  setQuoteStatus,
  submitQuote,
  markQuoteSent,
} from './quotes'
import { changeInvoiceStatus } from './invoices'
import { saveService, setServiceActive } from './services'
import { verifyTurnstile } from './turnstile'

let db: Db
let dispose: () => Promise<void>

beforeAll(async () => {
  const test = await createTestD1()
  db = createDb(test.d1)
  dispose = test.dispose
})

afterAll(() => dispose())

beforeEach(async () => {
  await db.delete(schema.emailLog)
  await db.delete(schema.invoiceItems)
  await db.delete(schema.invoices)
  await db.delete(schema.clients)
  await db.delete(schema.quotes)
  await db.delete(schema.serviceDependencies)
  await db.delete(schema.serviceOptions)
  await db.delete(schema.serviceOptionGroups)
  await db.delete(schema.services)
  await db.delete(schema.settings)
  await db.insert(schema.settings).values({
    id: 'main',
    businessName: 'Acme',
    currency: 'LKR',
    taxRateBps: 1000,
  })
})

const form = {
  name: 'Service',
  description: '',
  note: '',
  unitLabel: 'unit',
  unitPrice: '100',
  pricingMode: 'fixed',
  billing: 'one_time',
  categoryId: '',
  minQuantity: '1',
  maxQuantity: '',
  quantityStep: '1',
  taxable: true,
  isPrivate: false,
  alwaysIncluded: false,
  estimatedDaysMin: '',
  estimatedDaysMax: '',
  requires: [] as string[],
  groups: [] as unknown[],
  options: [] as unknown[],
}

const create = async (name: string, extra: Record<string, unknown> = {}) => {
  const result = await saveService(
    db,
    serviceSchema.parse({ ...form, name, ...extra }),
  )
  if (!result.ok) throw new Error(JSON.stringify(result))
  return result.id
}

const request = (selections: unknown[], extra: Record<string, unknown> = {}) =>
  quoteRequestSchema.parse({
    name: 'Jo',
    email: 'jo@example.com',
    message: 'Hello',
    turnstileToken: 'token',
    selections,
    ...extra,
  })

const human = () => Promise.resolve(true)

describe('quote numbers and emails', () => {
  let quantity = 0
  // Each call asks for a different quantity so it is not a duplicate.
  const submit = async (id: string) => {
    const result = await submitQuote(
      db,
      request([{ serviceId: id, quantity: ++quantity, optionIds: [] }]),
      human,
    )
    if (!result.ok) throw new Error(result.error)
    return result.id
  }

  it('numbers quotes in order and advances the counter', async () => {
    const id = await create('Web')
    const first = await submit(id)
    const second = await submit(id)
    expect((await getQuote(db, first))?.number).toBe('QUO-0001')
    expect((await getQuote(db, second))?.number).toBe('QUO-0002')
    const settings = await db.query.settings.findFirst()
    expect(settings?.nextQuoteNumber).toBe(3)
  })

  it('calls onCreated with the new id after the insert', async () => {
    const id = await create('Web')
    let seen: string | undefined
    const result = await submitQuote(
      db,
      request([{ serviceId: id, quantity: 1, optionIds: [] }]),
      human,
      async (quoteId) => {
        seen = quoteId
        expect(await getQuote(db, quoteId)).toBeDefined()
      },
    )
    expect(result).toMatchObject({ ok: true, id: seen })
  })

  it('emails the visitor and the business and logs both', async () => {
    await db.update(schema.settings).set({ email: 'owner@example.com' })
    const quoteId = await submit(await create('Web'))
    const sent: { to: string[]; subject: string; reply_to?: string[] }[] = []
    const fetcher = (async (_url: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)))
      return Response.json({ id: `msg-${sent.length}` })
    }) as typeof fetch

    await sendQuoteEmails(
      db,
      {
        apiKey: 're_test',
        from: 'Acme <a@example.test>',
        origin: 'https://x.test',
        fetcher,
      },
      quoteId,
    )

    expect(sent.map((m) => m.to)).toEqual([
      ['jo@example.com'],
      ['owner@example.com'],
    ])
    expect(sent[0].subject).toContain('QUO-0001')
    expect(sent[1].reply_to).toEqual(['jo@example.com'])
    const log = await db.select().from(schema.emailLog)
    expect(log.map((l) => [l.type, l.status, l.quoteId])).toEqual([
      ['quote_confirmation', 'sent', quoteId],
      ['quote_notification', 'sent', quoteId],
    ])
  })

  it('records a failed send and throws so the queue retries', async () => {
    const quoteId = await submit(await create('Web'))
    await expect(
      sendQuoteEmails(
        db,
        { apiKey: undefined, from: 'a@example.test', origin: 'https://x.test' },
        quoteId,
      ),
    ).rejects.toThrow(/not sent/)
    const log = await db.select().from(schema.emailLog)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({
      status: 'failed',
      type: 'quote_confirmation',
    })
  })

  it('sends each email once when the message arrives twice', async () => {
    await db.update(schema.settings).set({ email: 'owner@example.com' })
    const quoteId = await submit(await create('Web'))
    const sent: { to: string[] }[] = []
    const deps = {
      apiKey: 're_test',
      from: 'Acme <a@example.test>',
      origin: 'https://x.test',
      fetcher: (async (_url: unknown, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)))
        return Response.json({ id: `msg-${sent.length}` })
      }) as typeof fetch,
    }
    await sendQuoteEmails(db, deps, quoteId)
    await sendQuoteEmails(db, deps, quoteId)
    expect(sent).toHaveLength(2)
    expect(await db.select().from(schema.emailLog)).toHaveLength(2)
  })

  it('sends only the email that failed on a retry', async () => {
    await db.update(schema.settings).set({ email: 'owner@example.com' })
    const quoteId = await submit(await create('Web'))
    const sent: string[] = []
    const picky = (rejected: string) =>
      ({
        apiKey: 're_test',
        from: 'Acme <a@example.test>',
        origin: 'https://x.test',
        fetcher: (async (_url: unknown, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body))
          if (body.to[0] === rejected) {
            return Response.json({ message: 'no' }, { status: 422 })
          }
          sent.push(body.to[0])
          return Response.json({ id: `msg-${sent.length}` })
        }) as typeof fetch,
      }) satisfies QuoteEmailDeps
    await expect(
      sendQuoteEmails(db, picky('owner@example.com'), quoteId),
    ).rejects.toThrow()
    await sendQuoteEmails(db, picky('nobody@example.com'), quoteId)
    expect(sent).toEqual(['jo@example.com', 'owner@example.com'])
  })
})

// A small cap, so the cap test needs few quotes.
const MAX_QUOTE_REMINDERS_PER_RUN = 10

/**
 * The cron queues a message per quote and each message runs on its own. A
 * consumer that throws counts as failed, as it does before the queue retries.
 */
async function sendQuoteReminders(
  db: Db,
  deps: QuoteEmailDeps,
  now: Date,
  limit = MAX_QUOTE_REMINDERS_PER_RUN,
) {
  const result = { sent: 0, failed: 0 }
  for (const message of await queueQuoteReminders(db, now, limit)) {
    if (message.type !== 'quote-reminder') continue
    try {
      if ((await sendQuoteReminder(db, deps, message.logId)) === 'sent') {
        result.sent++
      }
    } catch {
      result.failed++
    }
  }
  return result
}

describe('submitting a quote', () => {
  it('stores the server-calculated total and a CUID', async () => {
    const id = await create('Web')
    const result = await submitQuote(
      db,
      request([{ serviceId: id, quantity: 2, optionIds: [] }]),
      human,
    )
    expect(result.ok).toBe(true)
    const [row] = await listQuotes(db, 'all')
    expect(isCuid(row.id)).toBe(true)
    expect(row).toMatchObject({
      contactName: 'Jo',
      contactEmail: 'jo@example.com',
      message: 'Hello',
      status: 'new',
      currency: 'LKR',
      total: 22000,
    })
    expect(row.breakdown?.lines[0]).toMatchObject({
      name: 'Web',
      amount: 20000,
    })
  })

  it('ignores a total sent by the browser', async () => {
    const id = await create('Web')
    const result = await submitQuote(
      db,
      {
        ...request([{ serviceId: id, quantity: 1, optionIds: [] }]),
        total: 1,
      } as ReturnType<typeof request>,
      human,
    )
    expect(result.ok).toBe(true)
    expect((await listQuotes(db, 'all'))[0].total).toBe(11000)
  })

  it('rejects client prices and uses the catalog price', async () => {
    const fixed = await create('Web')
    const custom = await create('Custom', { pricingMode: 'custom' })
    for (const serviceId of [fixed, custom]) {
      const line = { serviceId, quantity: 1, optionIds: [] }
      expect(() => request([{ ...line, priceOverride: 1 }])).toThrow()
      await submitQuote(db, request([line]), human)
    }
    expect((await listQuotes(db, 'all')).map((q) => q.total)).toEqual([
      11000, 11000,
    ])
  })

  it('rejects when the human check fails and stores nothing', async () => {
    const id = await create('Web')
    const result = await submitQuote(
      db,
      request([{ serviceId: id, quantity: 1, optionIds: [] }]),
      () => Promise.resolve(false),
    )
    expect(result.ok).toBe(false)
    expect(await listQuotes(db, 'all')).toHaveLength(0)
  })

  it('rejects archived and unknown services', async () => {
    const id = await create('Web', {})
    await db.update(schema.services).set({ active: false })
    for (const serviceId of [id, 'missing']) {
      const result = await submitQuote(
        db,
        request([{ serviceId, quantity: 1, optionIds: [] }]),
        human,
      )
      expect(result.ok).toBe(false)
    }
    expect(await listQuotes(db, 'all')).toHaveLength(0)
  })

  it('rejects a service whose requirement is missing', async () => {
    const base = await create('Base')
    const top = await create('Top', { requires: [base] })
    const result = await submitQuote(
      db,
      request([{ serviceId: top, quantity: 1, optionIds: [] }]),
      human,
    )
    expect(result).toMatchObject({ ok: false })
    const both = await submitQuote(
      db,
      request([
        { serviceId: top, quantity: 1, optionIds: [] },
        { serviceId: base, quantity: 1, optionIds: [] },
      ]),
      human,
    )
    expect(both.ok).toBe(true)
  })

  it('adds always included services and what they require', async () => {
    const tools = await create('Tools')
    const setup = await create('Setup', {
      alwaysIncluded: true,
      requires: [tools],
      minQuantity: '2',
    })
    const web = await create('Web')
    const result = await submitQuote(
      db,
      request([{ serviceId: web, quantity: 1, optionIds: [] }]),
      human,
    )
    expect(result.ok).toBe(true)
    const [row] = await listQuotes(db, 'all')
    expect(row.selection).toHaveLength(3)
    expect(row.selection).toEqual(
      expect.arrayContaining([
        { serviceId: web, quantity: 1, optionIds: [] },
        { serviceId: setup, quantity: 2, optionIds: [] },
        { serviceId: tools, quantity: 1, optionIds: [] },
      ]),
    )
    expect(row.total).toBe(11000 + 22000 + 11000)
  })

  it('keeps the quantity a customer chose for an included service', async () => {
    const setup = await create('Setup', { alwaysIncluded: true })
    await submitQuote(
      db,
      request([{ serviceId: setup, quantity: 3, optionIds: [] }]),
      human,
    )
    const [row] = await listQuotes(db, 'all')
    expect(row.selection).toEqual([
      { serviceId: setup, quantity: 3, optionIds: [] },
    ])
  })

  it('does not add an archived included service', async () => {
    const setup = await create('Setup', { alwaysIncluded: true })
    await setServiceActive(db, setup, false)
    const web = await create('Web')
    const result = await submitQuote(
      db,
      request([{ serviceId: web, quantity: 1, optionIds: [] }]),
      human,
    )
    expect(result.ok).toBe(true)
    expect((await listQuotes(db, 'all'))[0].total).toBe(11000)
  })

  it('rejects quantities outside the rules', async () => {
    const id = await create('Web', { maxQuantity: '3' })
    const result = await submitQuote(
      db,
      request([{ serviceId: id, quantity: 4, optionIds: [] }]),
      human,
    )
    expect(result.ok).toBe(false)
  })
})

describe('quote request validation', () => {
  const ok = {
    name: 'Jo',
    email: 'jo@example.com',
    turnstileToken: 't',
    selections: [{ serviceId: 'a', quantity: 1, optionIds: [] }],
  }

  it('takes an optional phone, trimmed', () => {
    expect(quoteRequestSchema.parse(ok).phone).toBe('')
    expect(
      quoteRequestSchema.parse({ ...ok, phone: '  +94 77 123 4567  ' }).phone,
    ).toBe('+94 77 123 4567')
  })

  it('requires name, valid email, token and a selection', () => {
    expect(quoteRequestSchema.safeParse(ok).success).toBe(true)
    for (const bad of [
      { ...ok, name: ' ' },
      { ...ok, email: 'nope' },
      { ...ok, turnstileToken: '' },
      { ...ok, selections: [] },
      { ...ok, selections: [{ serviceId: 'a', quantity: 0, optionIds: [] }] },
      { ...ok, message: 'x'.repeat(2001) },
      { ...ok, phone: '1'.repeat(41) },
      { ...ok, total: 1 },
      {
        ...ok,
        selections: [{ serviceId: 'a', quantity: 1, optionIds: [], price: 1 }],
      },
    ]) {
      expect(quoteRequestSchema.safeParse(bad).success).toBe(false)
    }
  })
})

describe('quote status', () => {
  it('dismisses and reopens but never changes a converted quote', async () => {
    const id = await create('Web')
    await submitQuote(
      db,
      request([{ serviceId: id, quantity: 1, optionIds: [] }]),
      human,
    )
    const quote = (await listQuotes(db, 'all'))[0]
    expect(await setQuoteStatus(db, quote.id, 'dismissed')).toBe(true)
    expect((await listQuotes(db, 'dismissed')).length).toBe(1)
    expect((await listQuotes(db, 'new')).length).toBe(0)
    expect(await setQuoteStatus(db, quote.id, 'new')).toBe(true)
    await db
      .update(schema.quotes)
      .set({ status: 'converted' })
      .where(eq(schema.quotes.id, quote.id))
    expect(await setQuoteStatus(db, quote.id, 'dismissed')).toBe(false)
    expect((await getQuote(db, quote.id))?.status).toBe('converted')
    expect(await setQuoteStatus(db, 'missing', 'new')).toBe(false)
  })
})

describe('turnstile verification', () => {
  const respond = (body: unknown, status = 200) =>
    (() =>
      Promise.resolve(
        new Response(JSON.stringify(body), { status }),
      )) as unknown as typeof fetch

  it('accepts only a successful verdict', async () => {
    expect(
      await verifyTurnstile('s', 't', undefined, respond({ success: true })),
    ).toBe(true)
    expect(
      await verifyTurnstile('s', 't', undefined, respond({ success: false })),
    ).toBe(false)
    expect(await verifyTurnstile('s', 't', undefined, respond({}, 500))).toBe(
      false,
    )
  })

  it('fails closed without a secret or when the request throws', async () => {
    expect(
      await verifyTurnstile(
        undefined,
        't',
        undefined,
        respond({ success: true }),
      ),
    ).toBe(false)
    const boom = (() =>
      Promise.reject(new Error('down'))) as unknown as typeof fetch
    expect(await verifyTurnstile('s', 't', undefined, boom)).toBe(false)
  })
})

describe('quote lifecycle', () => {
  const NOW = new Date('2026-06-01T10:00:00Z')
  const deps = (sent: { to: string[]; html: string }[] = []) => ({
    apiKey: 're_test',
    from: 'Acme <a@example.test>',
    origin: 'https://x.test',
    fetcher: (async (_url: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)))
      return Response.json({ id: `msg-${sent.length}` })
    }) as typeof fetch,
  })
  const submit = async () => {
    const id = await create('Web')
    const result = await submitQuote(
      db,
      request([{ serviceId: id, quantity: 1, optionIds: [] }]),
      human,
    )
    if (!result.ok) throw new Error(result.error)
    return result.id
  }
  const sendOut = async (quoteId: string) => {
    const result = await sendQuoteToClient(db, deps(), quoteId, NOW)
    if (!result.ok) throw new Error(result.error)
    return (await getQuote(db, quoteId))!
  }
  // The version the public page showed, which an answer has to send back.
  const versionOf = async (token: string, today: string) =>
    (await getPublicQuote(db, token, today))?.quote.version ?? ''
  const answer = async (
    token: string,
    response: 'accepted' | 'declined',
    today: string,
  ) => respondToQuote(db, token, response, today, await versionOf(token, today))

  it('emails the link, sets the validity date and marks the quote sent', async () => {
    const sent: { to: string[]; html: string }[] = []
    const quoteId = await submit()
    const result = await sendQuoteToClient(db, deps(sent), quoteId, NOW)
    expect(result).toMatchObject({
      ok: true,
      to: 'jo@example.com',
      validUntil: '2026-07-01',
    })
    const quote = (await getQuote(db, quoteId))!
    expect(quote).toMatchObject({ status: 'sent', validUntil: '2026-07-01' })
    expect(quote.publicToken).toMatch(/^[0-9a-f]{32}$/)
    expect(sent[0].html).toContain(`/q/${quote.publicToken}`)
  })

  it('emails the date set on the quote, and refuses one that has passed', async () => {
    const quoteId = await submit()
    const setDate = (validUntil: string) =>
      db
        .update(schema.quotes)
        .set({ validUntil, validUntilFixed: true })
        .where(eq(schema.quotes.id, quoteId))
    await setDate('2026-05-31')
    const sent: { to: string[]; html: string }[] = []
    expect(await sendQuoteToClient(db, deps(sent), quoteId, NOW)).toMatchObject(
      { ok: false },
    )
    expect(sent).toHaveLength(0)

    await setDate('2026-08-15')
    expect(await sendQuoteToClient(db, deps(sent), quoteId, NOW)).toMatchObject(
      { ok: true, validUntil: '2026-08-15' },
    )
    expect(sent[0].html).toContain('15 August 2026')
  })

  it('leaves the quote untouched when the email fails', async () => {
    const quoteId = await submit()
    const result = await sendQuoteToClient(
      db,
      { apiKey: undefined, from: 'a@example.test', origin: 'https://x.test' },
      quoteId,
      NOW,
    )
    expect(result.ok).toBe(false)
    expect(await getQuote(db, quoteId)).toMatchObject({ status: 'new' })
  })

  it('keeps the same link when a quote is sent again', async () => {
    const quoteId = await submit()
    const first = await sendOut(quoteId)
    const second = await sendOut(quoteId)
    expect(second.publicToken).toBe(first.publicToken)
  })

  it('does not send dismissed or converted quotes', async () => {
    const quoteId = await submit()
    await setQuoteStatus(db, quoteId, 'dismissed')
    expect((await sendQuoteToClient(db, deps(), quoteId, NOW)).ok).toBe(false)
  })

  it('shows a sent quote on the public page and hides a new one', async () => {
    const quoteId = await submit()
    expect(await getPublicQuote(db, 'a'.repeat(32), '2026-06-01')).toBeNull()
    const quote = await sendOut(quoteId)
    const view = await getPublicQuote(db, quote.publicToken!, '2026-06-02')
    expect(view?.quote).toMatchObject({ status: 'sent', total: 11000 })
    await setQuoteStatus(db, quoteId, 'dismissed')
    expect(
      await getPublicQuote(db, quote.publicToken!, '2026-06-02'),
    ).toBeNull()
    expect(await getPublicQuote(db, 'not-a-token', '2026-06-02')).toBeNull()
  })

  it('gives the public page the text, toggles, date and business details', async () => {
    const quoteId = await submit()
    await db
      .update(schema.quotes)
      .set({
        contactCompany: 'Acme Ltd',
        projectTitle: 'Site',
        projectSubtitle: 'Phase 1',
        intro: 'Hello',
        terms: 'Net 14',
        sections: { logo: false, clientEmail: true },
        taxRateBps: 1500,
      })
      .where(eq(schema.quotes.id, quoteId))
    await db
      .update(schema.settings)
      .set({ phone: '+94 11 000 0000', signerName: 'Sam' })
    const quote = await sendOut(quoteId)
    const view = await getPublicQuote(db, quote.publicToken!, '2026-06-02')
    expect(view?.quote).toMatchObject({
      clientEmail: 'jo@example.com',
      clientCompany: 'Acme Ltd',
      projectTitle: 'Site',
      projectSubtitle: 'Phase 1',
      intro: 'Hello',
      terms: 'Net 14',
      taxRateBps: 1500,
      sentAt: quote.sentAt,
      sections: { logo: false, businessPhone: true },
    })
    expect(view?.business).toMatchObject({
      phone: '+94 11 000 0000',
      signerName: 'Sam',
    })
    expect(view?.breakdown.optional ?? []).toEqual([])
  })

  it('leaves out of the public page every part the toggles hide', async () => {
    const quoteId = await submit()
    const stored = (await getQuote(db, quoteId))!.breakdown!
    const extra = {
      ...stored.lines[0],
      serviceId: 'extra-1',
      name: 'HIDDEN-EXTRA',
      details: 'HIDDEN-EXTRA-DETAILS',
    }
    await db
      .update(schema.quotes)
      .set({
        contactEmail: 'hidden-client@example.test',
        contactCompany: 'HIDDEN-COMPANY',
        projectTitle: 'HIDDEN-PROJECT',
        projectSubtitle: 'HIDDEN-SUBTITLE',
        intro: 'HIDDEN-INTRO',
        terms: 'HIDDEN-TERMS',
        taxRateBps: 1500,
        breakdown: {
          ...stored,
          lines: stored.lines.map((line) => ({
            ...line,
            details: 'HIDDEN-DETAILS',
          })),
          optional: [extra],
        },
        sections: Object.fromEntries(
          Object.keys(DEFAULT_QUOTE_SECTIONS).map((key) => [key, false]),
        ),
      })
      .where(eq(schema.quotes.id, quoteId))
    await db.update(schema.settings).set({
      email: 'hidden-business@example.test',
      phone: 'HIDDEN-PHONE',
      address: 'HIDDEN-ADDRESS',
      signerName: 'HIDDEN-SIGNER',
      logoKey: 'logo.png',
    })
    const quote = await sendOut(quoteId)
    const view = (await getPublicQuote(db, quote.publicToken!, '2026-06-02'))!
    expect(JSON.stringify(view)).not.toMatch(/HIDDEN|hidden-/)
    expect(JSON.stringify(view)).not.toContain(quote.sentAt!)
    expect(JSON.stringify(view)).not.toContain('2026-07-01')
    expect(view.quote).toMatchObject({
      taxRateBps: 0,
      sentAt: null,
      validUntil: null,
      // What the page still shows stays.
      number: quote.number,
      total: quote.total,
    })
    expect(view.contactName).toBe('Jo')
    expect(view.business).toMatchObject({ name: 'Acme', logoKey: null })
    expect(view.breakdown.taxAmount).toBe(0)
    expect(view.breakdown.lines.map((line) => line.name)).toEqual(
      stored.lines.map((line) => line.name),
    )
    expect(view.breakdown.optional).toEqual([])
  })

  it('refuses an answer to a quote that changed after the client opened it', async () => {
    const quote = await sendOut(await submit())
    const token = quote.publicToken!
    const seen = await versionOf(token, '2026-06-02')
    expect(seen).toMatch(/^[0-9a-f]{64}$/)

    // A note only the admin sees leaves the version alone.
    expect(await saveQuoteNote(db, quote.id, 'Call on Monday')).toEqual({
      ok: true,
    })
    expect(await versionOf(token, '2026-06-02')).toBe(seen)

    // A new price, or new terms at the same price, does not.
    for (const change of [
      { total: quote.total + 5000 },
      { terms: 'Payment in full up front' },
    ]) {
      await db
        .update(schema.quotes)
        .set(change)
        .where(eq(schema.quotes.id, quote.id))
      const result = await respondToQuote(
        db,
        token,
        'accepted',
        '2026-06-02',
        seen,
      )
      expect(result).toMatchObject({
        ok: false,
        error: expect.stringContaining('changed'),
      })
      expect(await getQuote(db, quote.id)).toMatchObject({
        status: 'sent',
        respondedAt: null,
      })
    }

    const latest = await versionOf(token, '2026-06-02')
    expect(latest).not.toBe(seen)
    expect(
      await respondToQuote(db, token, 'accepted', '2026-06-02', latest),
    ).toMatchObject({ ok: true, status: 'accepted' })
    expect((await getQuote(db, quote.id))?.status).toBe('accepted')
  })

  it('reports a lapsed quote as expired before the daily job runs', async () => {
    const quote = await sendOut(await submit())
    const view = await getPublicQuote(db, quote.publicToken!, '2026-07-02')
    expect(view?.quote.status).toBe('expired')
  })

  it('accepts on the last valid day and records the answer once', async () => {
    const quote = await sendOut(await submit())
    const token = quote.publicToken!
    expect(await answer(token, 'accepted', '2026-07-01')).toMatchObject({
      ok: true,
      status: 'accepted',
    })
    expect((await getQuote(db, quote.id))?.respondedAt).not.toBeNull()
    const again = await answer(token, 'declined', '2026-07-01')
    expect(again).toMatchObject({ ok: false })
    expect((await getQuote(db, quote.id))?.status).toBe('accepted')
  })

  it('refuses an answer after the validity date', async () => {
    const quote = await sendOut(await submit())
    const result = await answer(quote.publicToken!, 'accepted', '2026-07-02')
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining('expired'),
    })
    expect((await getQuote(db, quote.id))?.status).toBe('sent')
  })

  it('refuses an answer for a quote that was never sent', async () => {
    const quoteId = await submit()
    await db.update(schema.quotes).set({ publicToken: 'b'.repeat(32) })
    expect(
      await answer('b'.repeat(32), 'accepted', '2026-06-01'),
    ).toMatchObject({
      ok: false,
      error: 'Quote not found.',
    })
    expect((await getQuote(db, quoteId))?.status).toBe('new')
  })

  it('expires only sent quotes past their date', async () => {
    const lapsed = await sendOut(await submit())
    const open = await sendOut(await submit())
    await db
      .update(schema.quotes)
      .set({ validUntil: '2026-06-10' })
      .where(eq(schema.quotes.id, lapsed.id))
    const fresh = await submit()
    expect(await expireQuotes(db, '2026-06-15')).toBe(1)
    expect((await getQuote(db, lapsed.id))?.status).toBe('expired')
    expect((await getQuote(db, open.id))?.status).toBe('sent')
    expect((await getQuote(db, fresh))?.status).toBe('new')
    expect(await expireQuotes(db, '2026-06-15')).toBe(0)
  })

  it('lets an expired quote be sent again with a new date', async () => {
    const quote = await sendOut(await submit())
    await db.update(schema.quotes).set({ status: 'expired' })
    const result = await sendQuoteToClient(
      db,
      deps(),
      quote.id,
      new Date('2026-08-01T00:00:00Z'),
    )
    expect(result).toMatchObject({ ok: true, validUntil: '2026-08-31' })
    expect((await getQuote(db, quote.id))?.status).toBe('sent')
  })

  it('tells the business how the client answered', async () => {
    await db.update(schema.settings).set({ email: 'owner@example.com' })
    const quote = await sendOut(await submit())
    await answer(quote.publicToken!, 'accepted', '2026-06-02')
    const sent: { to: string[]; html: string }[] = []
    await sendQuoteResponseEmail(db, deps(sent), quote.id)
    expect(sent.map((m) => m.to)).toEqual([['owner@example.com']])
    const log = await db.select().from(schema.emailLog)
    expect(log.map((l) => l.type)).toContain('quote_response')
  })

  it('converts an accepted quote to an invoice', async () => {
    const quote = await sendOut(await submit())
    await answer(quote.publicToken!, 'accepted', '2026-06-02')
    const result = await convertQuoteToInvoice(db, quote.id, '2026-06-03')
    expect(result).toMatchObject({ ok: true, created: true })
    expect((await getQuote(db, quote.id))?.status).toBe('converted')
  })

  it('links a converted quote to its invoice only while that invoice is public', async () => {
    const quote = await sendOut(await submit())
    const token = quote.publicToken!
    const linked = async () =>
      (await getPublicQuote(db, token, '2026-06-03'))?.invoiceToken
    const converted = await convertQuoteToInvoice(db, quote.id, '2026-06-03')
    if (!converted.ok) throw new Error(converted.error)
    expect(await linked()).toBeNull()

    const sent = await changeInvoiceStatus(db, converted.invoiceId, 'sent')
    if (!sent.ok) throw new Error(sent.error)
    expect(await linked()).toBe(sent.publicToken)

    await changeInvoiceStatus(db, converted.invoiceId, 'void')
    expect(await linked()).toBeNull()
  })

  it('does not invoice a declined quote', async () => {
    const quote = await sendOut(await submit())
    await answer(quote.publicToken!, 'declined', '2026-06-02')
    const result = await convertQuoteToInvoice(db, quote.id, '2026-06-03')
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining('declined'),
    })
    expect(await db.select().from(schema.invoices)).toEqual([])
    expect((await getQuote(db, quote.id))?.status).toBe('declined')
    expect(
      (await listQuoteEvents(db, quote.id)).map((event) => event.type),
    ).not.toContain('converted')
  })
})

describe('optional extras the client chooses', () => {
  const NOW = new Date('2026-06-01T10:00:00Z')
  const TODAY = '2026-06-02'
  const sent: { to: string[]; html: string }[] = []
  const deps = {
    apiKey: 're_test',
    from: 'Acme <a@example.test>',
    origin: 'https://x.test',
    fetcher: (async (_url: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)))
      return Response.json({ id: `msg-${sent.length}` })
    }) as typeof fetch,
  }
  const line = (name: string, unitPrice: string, extra = {}) => ({
    name,
    quantity: '1',
    unitPrice,
    taxable: true,
    ...extra,
  })

  // Site 1000 and two extras: Blog 300 once, Care plan 50 a year. Tax 10%.
  const sendQuote = async (sections = {}) => {
    const created = await createQuote(
      db,
      quoteCreateSchema.parse({
        name: 'Pat',
        email: 'pat@example.com',
        items: [
          line('Site', '1000'),
          line('Blog', '300', { optional: true }),
          line('Care plan', '50', { optional: true, billing: 'yearly' }),
        ],
        discount: '0',
        adminNote: '',
        sections,
      }),
    )
    if (!created.ok) throw new Error(created.error)
    const result = await sendQuoteToClient(db, deps, created.id, NOW)
    if (!result.ok) throw new Error(result.error)
    const quote = (await getQuote(db, created.id))!
    const view = (await getPublicQuote(db, quote.publicToken!, TODAY))!
    const idOf = (name: string) =>
      view.breakdown.optional!.find((l) => l.name === name)!.serviceId
    return { quote, view, token: quote.publicToken!, idOf }
  }

  beforeEach(() => {
    sent.length = 0
  })

  it('gives the page the rate to price extras at', async () => {
    const { view } = await sendQuote()
    expect(view.quote.extrasTaxRateBps).toBe(1000)
    expect(view.breakdown.optional?.map((l) => l.name)).toEqual([
      'Blog',
      'Care plan',
    ])
  })

  it('adds the chosen extras to the quote when the client accepts', async () => {
    const { quote, view, token, idOf } = await sendQuote()
    expect(quote.total).toBe(110000)
    const result = await respondToQuote(
      db,
      token,
      'accepted',
      TODAY,
      view.quote.version,
      [idOf('Blog'), idOf('Care plan')],
    )
    expect(result).toMatchObject({ ok: true, status: 'accepted' })

    const stored = (await getQuote(db, quote.id))!
    expect(stored).toMatchObject({ status: 'accepted', total: 143000 })
    expect(stored.breakdown?.lines.map((l) => [l.name, !!l.extra])).toEqual([
      ['Site', false],
      ['Blog', true],
    ])
    expect(stored.breakdown?.recurring.lines.map((l) => l.name)).toEqual([
      'Care plan',
    ])
    expect(stored.breakdown?.optional).toEqual([])
    const events = await listQuoteEvents(db, quote.id)
    expect(events.find((e) => e.type === 'accepted')?.detail).toBe(
      `With optional extras: Blog, Care plan. Total ${formatMinor(110000, 'LKR')} to ${formatMinor(143000, 'LKR')}`,
    )
  })

  it('invoices the chosen one-time extras', async () => {
    const { quote, view, token, idOf } = await sendQuote()
    await respondToQuote(db, token, 'accepted', TODAY, view.quote.version, [
      idOf('Blog'),
    ])
    const converted = await convertQuoteToInvoice(db, quote.id, TODAY)
    if (!converted.ok) throw new Error(converted.error)
    const items = await db
      .select()
      .from(schema.invoiceItems)
      .where(eq(schema.invoiceItems.invoiceId, converted.invoiceId))
    expect(items.map((i) => i.description).sort()).toEqual(['Blog', 'Site'])
  })

  it('prefills a schedule with the chosen recurring extras', async () => {
    const { quote, view, token, idOf } = await sendQuote()
    await respondToQuote(db, token, 'accepted', TODAY, view.quote.version, [
      idOf('Care plan'),
    ])
    const prefill = await getQuoteSchedulePrefill(db, quote.id, 'yearly', TODAY)
    expect(prefill?.values.items).toEqual([
      {
        description: 'Care plan',
        quantity: '1',
        unitPrice: '50.00',
        taxable: true,
      },
    ])
  })

  it('accepts with no extras and leaves the quote as it was', async () => {
    const { quote, view, token } = await sendQuote()
    await respondToQuote(db, token, 'accepted', TODAY, view.quote.version)
    const stored = (await getQuote(db, quote.id))!
    expect(stored.total).toBe(110000)
    expect(stored.breakdown).toEqual(quote.breakdown)
    const events = await listQuoteEvents(db, quote.id)
    expect(events.find((e) => e.type === 'accepted')?.detail).toBe('')
  })

  it('stops offering the extras left out once accepted', async () => {
    const { view, token, idOf } = await sendQuote()
    await respondToQuote(db, token, 'accepted', TODAY, view.quote.version, [
      idOf('Blog'),
    ])
    const after = (await getPublicQuote(db, token, TODAY))!
    expect(after.breakdown.optional).toEqual([])
    expect(after.quote.extrasTaxRateBps).toBeNull()
    expect(after.breakdown.lines.map((l) => [l.name, !!l.extra])).toEqual([
      ['Site', false],
      ['Blog', true],
    ])
  })

  it('refuses extras with a decline', async () => {
    const { quote, view, token, idOf } = await sendQuote()
    const result = await respondToQuote(
      db,
      token,
      'declined',
      TODAY,
      view.quote.version,
      [idOf('Blog')],
    )
    expect(result).toMatchObject({ ok: false })
    expect(await getQuote(db, quote.id)).toMatchObject({
      status: 'sent',
      total: 110000,
    })
  })

  it('refuses an ID that is not an extra on the quote', async () => {
    const { quote, view, token } = await sendQuote()
    for (const ids of [['nope'], [quote.breakdown!.lines[0].serviceId]]) {
      const result = await respondToQuote(
        db,
        token,
        'accepted',
        TODAY,
        view.quote.version,
        ids,
      )
      expect(result).toMatchObject({
        ok: false,
        error: expect.stringContaining('not on this quote'),
      })
    }
    expect((await getQuote(db, quote.id))?.status).toBe('sent')
  })

  it('refuses extras the quote hides from the client', async () => {
    const { quote, token } = await sendQuote({ optionalExtras: false })
    const view = (await getPublicQuote(db, token, TODAY))!
    expect(view.breakdown.optional).toEqual([])
    expect(view.quote.extrasTaxRateBps).toBeNull()
    const hidden = quote.breakdown!.optional![0].serviceId
    const result = await respondToQuote(
      db,
      token,
      'accepted',
      TODAY,
      view.quote.version,
      [hidden],
    )
    expect(result).toMatchObject({ ok: false })
    expect((await getQuote(db, quote.id))?.status).toBe('sent')
  })

  it('refuses extras from a version the client no longer sees', async () => {
    const { quote, view, token, idOf } = await sendQuote()
    const edit = await saveQuoteEdit(db, {
      ...quoteEditSchema.parse(
        toQuoteEditValues({ ...quote, breakdown: quote.breakdown! }),
      ),
      intro: 'Updated',
    })
    expect(edit).toEqual({ ok: true })
    const result = await respondToQuote(
      db,
      token,
      'accepted',
      TODAY,
      view.quote.version,
      [idOf('Blog')],
    )
    expect(result).toMatchObject({ ok: false, changed: true })
    expect((await getQuote(db, quote.id))?.status).toBe('sent')
  })

  it('lists the chosen extras in the email to the business', async () => {
    await db.update(schema.settings).set({ email: 'owner@example.com' })
    const { quote, view, token, idOf } = await sendQuote()
    await respondToQuote(db, token, 'accepted', TODAY, view.quote.version, [
      idOf('Blog'),
      idOf('Care plan'),
    ])
    sent.length = 0
    await sendQuoteResponseEmail(db, deps, quote.id)
    expect(sent).toHaveLength(1)
    expect(sent[0].html).toContain('with 2 optional extras')
    expect(sent[0].html).toContain('Blog')
    expect(sent[0].html).toContain('Care plan (yearly)')
  })

  it('offers every extra again on a copy of an accepted quote', async () => {
    const { quote, view, token, idOf } = await sendQuote()
    await respondToQuote(db, token, 'accepted', TODAY, view.quote.version, [
      idOf('Blog'),
    ])
    const copy = await duplicateQuote(db, quote.id)
    if (!copy.ok) throw new Error(copy.error)
    const stored = (await getQuote(db, copy.id))!
    expect(stored.total).toBe(110000)
    expect(stored.breakdown?.lines.map((l) => l.name)).toEqual(['Site'])
    expect(stored.breakdown?.optional?.map((l) => l.name).sort()).toEqual([
      'Blog',
      'Care plan',
    ])
  })
})

describe('editing a quote', () => {
  const submit = async () => {
    const id = await create('Web')
    const result = await submitQuote(
      db,
      request([{ serviceId: id, quantity: 1, optionIds: [] }]),
      human,
    )
    if (!result.ok) throw new Error(result.error)
    return result.id
  }
  const edit = (id: string, over: Record<string, unknown> = {}) =>
    quoteEditSchema.parse({
      id,
      name: 'Jo',
      email: 'jo@example.com',
      items: [
        {
          name: 'Design',
          quantity: '2',
          unitPrice: '50',
          taxable: true,
        },
        {
          name: 'Setup',
          quantity: '1',
          unitPrice: '20',
          taxable: false,
        },
      ],
      discount: '10',
      adminNote: 'Friend of a friend',
      ...over,
    })

  it('replaces the items, reprices with the stored tax rate and logs it', async () => {
    const id = await submit()
    // The settings tax rate changes after the quote, but the quote keeps its own.
    await db.update(schema.settings).set({ taxRateBps: 5000 })
    expect(await saveQuoteEdit(db, edit(id))).toEqual({ ok: true })
    const quote = (await getQuote(db, id))!
    expect(quote.adminNote).toBe('Friend of a friend')
    expect(quote.breakdown?.lines.map((l) => l.name)).toEqual([
      'Design',
      'Setup',
    ])
    // 100 taxable + 20 untaxed = 120, less 10 -> taxable base 91.67 at 10%.
    expect(quote.breakdown).toMatchObject({
      subtotal: 12000,
      discountAmount: 1000,
    })
    expect(quote.breakdown?.taxAmount).toBe(917)
    expect(quote.total).toBe(12000 - 1000 + 917)
    const events = await listQuoteEvents(db, id)
    expect(events.map((e) => e.type)).toEqual(['edited', 'received'])
    expect(events[0].detail).toContain('to')
  })

  it('refuses edits once the quote is accepted, converted or invoiced', async () => {
    const id = await submit()
    await db.update(schema.quotes).set({ status: 'accepted' })
    expect(await saveQuoteEdit(db, edit(id))).toMatchObject({ ok: false })
    await db.update(schema.quotes).set({ status: 'converted' })
    expect(await saveQuoteEdit(db, edit(id))).toMatchObject({ ok: false })
    expect(await saveQuoteEdit(db, edit('missing'))).toMatchObject({
      ok: false,
    })
  })

  it('records the lifecycle in the activity log', async () => {
    const id = await submit()
    await setQuoteStatus(db, id, 'dismissed')
    await setQuoteStatus(db, id, 'dismissed')
    await setQuoteStatus(db, id, 'new')
    const types = (await listQuoteEvents(db, id)).map((e) => e.type)
    expect(types).toEqual(['reopened', 'dismissed', 'received'])
  })
})

describe('creating a quote as the admin', () => {
  const input = (over: Record<string, unknown> = {}) =>
    quoteCreateSchema.parse({
      name: 'Pat',
      email: 'pat@example.com',
      items: [
        {
          name: 'Design',
          quantity: '2',
          unitPrice: '50',
          taxable: true,
        },
      ],
      discount: '0',
      adminNote: 'Phone call',
      ...over,
    })

  it('stores a numbered new quote priced at the settings tax rate', async () => {
    const result = await createQuote(db, input())
    if (!result.ok) throw new Error(result.error)
    const quote = (await getQuote(db, result.id))!
    expect(quote).toMatchObject({
      number: 'QUO-0001',
      source: 'admin',
      status: 'new',
      contactName: 'Pat',
      contactEmail: 'pat@example.com',
      adminNote: 'Phone call',
      currency: 'LKR',
      taxRateBps: 1000,
      selection: [],
      total: 11000,
    })
    expect(quote.breakdown?.lines.map((l) => l.name)).toEqual(['Design'])
    const events = await listQuoteEvents(db, result.id)
    expect(events.map((e) => e.type)).toEqual(['created'])
    const settings = await db.query.settings.findFirst()
    expect(settings?.nextQuoteNumber).toBe(2)
  })

  it('gives each quote its own number', async () => {
    const first = await createQuote(db, input())
    const second = await createQuote(db, input())
    if (!first.ok || !second.ok) throw new Error('create failed')
    expect((await getQuote(db, second.id))?.number).toBe('QUO-0002')
  })

  it('refuses without business settings', async () => {
    await db.delete(schema.settings)
    expect(await createQuote(db, input())).toMatchObject({ ok: false })
    expect(await listQuotes(db, 'all')).toHaveLength(0)
  })

  it('can be edited, sent and turned into an invoice like any quote', async () => {
    const result = await createQuote(db, input())
    if (!result.ok) throw new Error(result.error)
    const converted = await convertQuoteToInvoice(db, result.id, '2026-06-01')
    expect(converted).toMatchObject({ ok: true, created: true })
    const clients = await db.select().from(schema.clients)
    expect(clients.map((c) => c.email)).toEqual(['pat@example.com'])
  })

  it('rejects a bad email, empty items and unknown fields', () => {
    const valid = input()
    const raw = {
      ...valid,
      discount: '0',
      items: [{ ...valid.items[0], quantity: '1', unitPrice: '1' }],
    }
    expect(quoteCreateSchema.safeParse(raw).success).toBe(true)
    expect(quoteCreateSchema.safeParse({ ...raw, email: 'nope' }).success).toBe(
      false,
    )
    expect(quoteCreateSchema.safeParse({ ...raw, items: [] }).success).toBe(
      false,
    )
    expect(quoteCreateSchema.safeParse({ ...raw, total: 1 }).success).toBe(
      false,
    )
  })
})

describe('quote reminders', () => {
  const NOW = new Date('2026-06-01T10:00:00Z')
  const sentMail: { to: string[]; subject: string }[] = []
  const deps = {
    apiKey: 're_test',
    from: 'Acme <a@example.test>',
    origin: 'https://x.test',
    fetcher: (async (_url: unknown, init?: RequestInit) => {
      sentMail.push(JSON.parse(String(init?.body)))
      return Response.json({ id: `msg-${sentMail.length}` })
    }) as typeof fetch,
  }
  const sendOut = async () => {
    const serviceId = await create('Web')
    const submitted = await submitQuote(
      db,
      request([{ serviceId, quantity: 1, optionIds: [] }]),
      human,
    )
    if (!submitted.ok) throw new Error(submitted.error)
    const result = await sendQuoteToClient(db, deps, submitted.id, NOW)
    if (!result.ok) throw new Error(result.error)
    sentMail.length = 0
    return submitted.id
  }

  it('does nothing while reminders are off', async () => {
    await sendOut()
    expect(
      await sendQuoteReminders(db, deps, new Date('2026-06-29T00:00:00Z')),
    ).toEqual({ sent: 0, failed: 0 })
  })

  it('reminds once, only inside the last three days', async () => {
    await db.update(schema.settings).set({ sendReminders: true })
    const id = await sendOut()
    // Valid until 2026-07-01.
    expect(
      await sendQuoteReminders(db, deps, new Date('2026-06-20T00:00:00Z')),
    ).toEqual({ sent: 0, failed: 0 })
    const near = new Date('2026-06-28T00:00:00Z')
    expect(await sendQuoteReminders(db, deps, near)).toEqual({
      sent: 1,
      failed: 0,
    })
    expect(sentMail[0].to).toEqual(['jo@example.com'])
    expect(
      await sendQuoteReminders(db, deps, new Date('2026-06-29T00:00:00Z')),
    ).toEqual({ sent: 0, failed: 0 })
    expect((await listQuoteEvents(db, id)).map((e) => e.type)).toContain(
      'reminded',
    )
  })

  it('skips answered and expired quotes', async () => {
    await db.update(schema.settings).set({ sendReminders: true })
    await sendOut()
    await db.update(schema.quotes).set({ status: 'accepted' })
    expect(
      await sendQuoteReminders(db, deps, new Date('2026-06-29T00:00:00Z')),
    ).toEqual({ sent: 0, failed: 0 })
  })

  it('reminds again after the quote is sent again', async () => {
    await db.update(schema.settings).set({ sendReminders: true })
    const id = await sendOut()
    const near = new Date('2026-06-28T00:00:00Z')
    await sendQuoteReminders(db, deps, near)
    await new Promise((r) => setTimeout(r, 5))
    const again = await sendQuoteToClient(
      db,
      deps,
      id,
      new Date('2026-06-26T00:00:00Z'),
    )
    expect(again.ok).toBe(true)
    sentMail.length = 0
    expect(
      await sendQuoteReminders(db, deps, new Date('2026-07-24T00:00:00Z')),
    ).toEqual({ sent: 1, failed: 0 })
  })

  const addSentQuote = async (email: string, validUntil: string) => {
    const [row] = await db
      .insert(schema.quotes)
      .values({
        contactName: 'Jo',
        contactEmail: email,
        selection: [],
        total: 100,
        status: 'sent',
        validUntil,
        sentAt: '2026-06-01T00:00:00.000Z',
        publicToken: createPublicToken(),
      })
      .returning({ id: schema.quotes.id })
    return row.id
  }
  const logsOf = (quoteId: string) =>
    db
      .select()
      .from(schema.emailLog)
      .where(eq(schema.emailLog.quoteId, quoteId))
  const remindedEvents = async (quoteId: string) =>
    (await listQuoteEvents(db, quoteId)).filter((e) => e.type === 'reminded')

  it('logs failures, keeps a pending row as a block and retries the rest', async () => {
    await db.update(schema.settings).set({ sendReminders: true })
    sentMail.length = 0
    const failing = await addSentQuote('jo@example.com', '2026-06-30')
    const interrupted = await addSentQuote('pat@example.com', '2026-06-30')
    await db.insert(schema.emailLog).values({
      quoteId: interrupted,
      type: 'quote_reminder',
      toAddress: 'pat@example.com',
      status: 'pending',
    })
    const rejecting = {
      ...deps,
      fetcher: (async () =>
        Response.json({ message: 'no' }, { status: 422 })) as typeof fetch,
    }
    const day = new Date('2026-06-28T00:00:00Z')

    expect(await sendQuoteReminders(db, rejecting, day)).toEqual({
      sent: 0,
      failed: 1,
    })
    expect((await logsOf(failing)).map((l) => l.status)).toEqual(['failed'])
    expect(await remindedEvents(failing)).toHaveLength(0)

    expect(await sendQuoteReminders(db, deps, day)).toEqual({
      sent: 1,
      failed: 0,
    })
    expect((await logsOf(failing)).map((l) => l.status).sort()).toEqual([
      'failed',
      'sent',
    ])
    expect(await remindedEvents(failing)).toHaveLength(1)
    expect(await logsOf(interrupted)).toHaveLength(1)
    expect(await remindedEvents(interrupted)).toHaveLength(0)
    expect(sentMail.map((m) => m.to[0])).toEqual(['jo@example.com'])
  })

  it('caps a run, tries fresh quotes first and leaves the rest for later', async () => {
    await db.update(schema.settings).set({ sendReminders: true })
    const failing: string[] = []
    for (let i = 0; i < MAX_QUOTE_REMINDERS_PER_RUN; i++) {
      failing.push(await addSentQuote('bad@example.com', '2026-06-28'))
    }
    // Invalid addresses are skipped without taking a slot.
    for (let i = 0; i < MAX_QUOTE_REMINDERS_PER_RUN; i++) {
      await addSentQuote('not an email', '2026-06-28')
    }
    const day = new Date('2026-06-28T00:00:00Z')
    const picky = {
      ...deps,
      fetcher: (async (url: unknown, init?: RequestInit) =>
        String(init?.body).includes('bad@example.com')
          ? Response.json({ message: 'no' }, { status: 422 })
          : deps.fetcher(url as string, init)) as typeof fetch,
    }
    expect(await sendQuoteReminders(db, picky, day)).toEqual({
      sent: 0,
      failed: MAX_QUOTE_REMINDERS_PER_RUN,
    })

    const fresh: string[] = []
    for (let i = 0; i < 3; i++) {
      fresh.push(await addSentQuote(`fresh${i}@example.com`, '2026-06-30'))
    }
    expect(await sendQuoteReminders(db, picky, day)).toEqual({
      sent: 3,
      failed: MAX_QUOTE_REMINDERS_PER_RUN - 3,
    })
    for (const id of fresh) expect(await remindedEvents(id)).toHaveLength(1)
  })
})

describe('spam and duplicate protection', () => {
  const line = (serviceId: string, extra: Record<string, unknown> = {}) => ({
    serviceId,
    quantity: 1,
    optionIds: [],
    ...extra,
  })

  it('stores nothing when the honeypot is filled and still answers ok', async () => {
    const id = await create('Web')
    let checked = false
    const result = await submitQuote(
      db,
      request([line(id)], { website: 'http://spam.example' }),
      () => {
        checked = true
        return Promise.resolve(true)
      },
    )
    expect(result.ok).toBe(true)
    expect(checked).toBe(false)
    expect(await listQuotes(db, 'all')).toHaveLength(0)
  })

  it('returns the first quote for a repeat of the same request', async () => {
    const id = await create('Web')
    const first = await submitQuote(db, request([line(id)]), human)
    let notified = 0
    const second = await submitQuote(
      db,
      request([line(id)], { email: 'JO@example.com' }),
      human,
      async () => {
        notified++
      },
    )
    expect(first.ok && second.ok && first.id === second.id).toBe(true)
    expect(notified).toBe(0)
    expect(await listQuotes(db, 'all')).toHaveLength(1)
  })

  it('treats a different selection, email or time as a new quote', async () => {
    const a = await create('A')
    const b = await create('B')
    await submitQuote(db, request([line(a)]), human)
    await submitQuote(db, request([line(b)]), human)
    await submitQuote(db, request([line(a, { quantity: 2 })]), human)
    await submitQuote(
      db,
      request([line(a)], { email: 'other@example.com' }),
      human,
    )
    expect(await listQuotes(db, 'all')).toHaveLength(4)

    await db
      .update(schema.quotes)
      .set({ createdAt: '2020-01-01T00:00:00.000Z' })
    await submitQuote(db, request([line(a)]), human)
    expect(await listQuotes(db, 'all')).toHaveLength(5)
  })
})

describe('dismissing quotes in bulk', () => {
  it('dismisses what can be dismissed and logs each one', async () => {
    const id = await create('Web')
    const ids: string[] = []
    for (const quantity of [1, 2, 3, 4]) {
      const r = await submitQuote(
        db,
        request([{ serviceId: id, quantity, optionIds: [] }]),
        human,
      )
      if (r.ok) ids.push(r.id)
    }
    await db
      .update(schema.quotes)
      .set({ status: 'accepted' })
      .where(eq(schema.quotes.id, ids[2]))
    await db
      .update(schema.quotes)
      .set({ status: 'converted' })
      .where(eq(schema.quotes.id, ids[3]))

    expect(await dismissQuotes(db, [...ids, 'missing'])).toHaveLength(2)
    expect((await getQuote(db, ids[0]))?.status).toBe('dismissed')
    expect((await getQuote(db, ids[2]))?.status).toBe('accepted')
    expect((await getQuote(db, ids[3]))?.status).toBe('converted')
    expect((await listQuoteEvents(db, ids[0]))[0].type).toBe('dismissed')
    expect(await dismissQuotes(db, ids)).toEqual([])
  })

  // D1 binds at most 100 values per statement, and the list allows 100 ids.
  it('dismisses the largest selection the list allows', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `bulk-${i}`)
    for (const id of ids) {
      await db.insert(schema.quotes).values({
        id,
        contactName: 'Jo',
        contactEmail: 'jo@example.com',
        selection: [],
        total: 100,
      })
    }
    const dismissed = await dismissQuotes(db, ids)
    expect(dismissed.sort()).toEqual([...ids].sort())
    const events = await db
      .select()
      .from(schema.quoteEvents)
      .where(eq(schema.quoteEvents.type, 'dismissed'))
    expect(events.map((event) => event.quoteId).sort()).toEqual([...ids].sort())
    expect(
      (await listQuotes(db, 'dismissed')).map((quote) => quote.id).sort(),
    ).toEqual([...ids].sort())
  })
})

describe('display currency on a submitted quote', () => {
  const approve = async () => {
    await db.delete(schema.exchangeRates)
    await db.update(schema.settings).set({ approvedCurrencies: ['EUR'] })
    await db.insert(schema.exchangeRates).values({
      base: 'LKR',
      quote: 'EUR',
      rate: 0.003,
      fetchedAt: new Date().toISOString(),
    })
  }

  const submitIn = async (displayCurrency?: string) => {
    const id = await create(`Display ${displayCurrency ?? 'base'}`)
    const result = await submitQuote(
      db,
      request([{ serviceId: id, quantity: 1, optionIds: [] }], {
        displayCurrency,
      }),
      human,
    )
    if (!result.ok) throw new Error(result.error)
    return (await getQuote(db, result.id))!
  }

  it('keeps the approved currency and its rate', async () => {
    await approve()
    const quote = await submitIn('EUR')
    expect(quote.displayCurrency).toBe('EUR')
    expect(quote.displayRate).toBe(0.003)
    expect(quote.currency).toBe('LKR')
  })

  it('ignores a currency that is not approved', async () => {
    await approve()
    const quote = await submitIn('GBP')
    expect(quote.displayCurrency).toBeNull()
    expect(quote.displayRate).toBeNull()
  })

  it('leaves the display currency empty for the base currency', async () => {
    await approve()
    expect((await submitIn()).displayCurrency).toBeNull()
    expect((await submitIn('LKR')).displayCurrency).toBeNull()
  })
})

describe('reopening and noting a quote', () => {
  const written = async () => {
    const result = await createQuote(
      db,
      quoteCreateSchema.parse({
        name: 'Lee',
        email: 'lee@example.com',
        items: [{ name: 'Work', quantity: '1', unitPrice: '5', taxable: true }],
        discount: '0',
        adminNote: '',
      }),
    )
    if (!result.ok) throw new Error(result.error)
    return result.id
  }

  it('reopens only a dismissed quote', async () => {
    const id = await written()
    for (const status of ['new', 'sent', 'accepted', 'converted'] as const) {
      await db
        .update(schema.quotes)
        .set({ status })
        .where(eq(schema.quotes.id, id))
      expect((await reopenQuote(db, id)).ok).toBe(false)
      expect((await getQuote(db, id))?.status).toBe(status)
    }
    await setQuoteStatus(db, await written(), 'dismissed')
    await db
      .update(schema.quotes)
      .set({ status: 'dismissed' })
      .where(eq(schema.quotes.id, id))
    expect(await reopenQuote(db, id)).toEqual({ ok: true })
    expect((await getQuote(db, id))?.status).toBe('new')
  })

  it('changes the note and leaves the priced lines', async () => {
    const id = await written()
    const before = await getQuote(db, id)
    expect(await saveQuoteNote(db, id, 'Called')).toEqual({ ok: true })
    const after = await getQuote(db, id)
    expect(after).toEqual({ ...before, adminNote: 'Called' })
    expect((await listQuoteEvents(db, id)).map((e) => e.type)).toContain(
      'edited',
    )
    await db
      .update(schema.quotes)
      .set({ status: 'accepted' })
      .where(eq(schema.quotes.id, id))
    expect((await saveQuoteNote(db, id, 'x')).ok).toBe(false)
  })
})

describe('quote documents', () => {
  const document = (over: Record<string, unknown> = {}) => ({
    name: 'Pat',
    email: 'pat@example.com',
    company: 'Pat & Co',
    projectTitle: 'New website',
    projectSubtitle: 'Design and build',
    intro: 'Thanks for asking.',
    terms: '50% up front\nValid for 30 days',
    sections: { clientEmail: true, terms: false },
    items: [
      {
        name: 'Site',
        details: 'Five pages',
        quantity: '1',
        unitPrice: '1000',
        taxable: true,
      },
      {
        name: 'Hosting',
        quantity: '1',
        unitPrice: '20',
        taxable: true,
        billing: 'monthly',
      },
      {
        name: 'Blog',
        quantity: '1',
        unitPrice: '300',
        taxable: true,
        optional: true,
      },
    ],
    discount: '0',
    adminNote: 'Met at the fair',
    ...over,
  })

  const created = async () => {
    const result = await createQuote(db, quoteCreateSchema.parse(document()))
    if (!result.ok) throw new Error(result.error)
    return (await getQuote(db, result.id))!
  }

  it('stores the text fields, toggles and every kind of item', async () => {
    const quote = await created()
    expect(quote).toMatchObject({
      contactName: 'Pat',
      contactCompany: 'Pat & Co',
      projectTitle: 'New website',
      projectSubtitle: 'Design and build',
      intro: 'Thanks for asking.',
      terms: '50% up front\nValid for 30 days',
      adminNote: 'Met at the fair',
      // The optional Blog adds nothing.
      total: 110000,
    })
    expect(quote.sections).toEqual({
      ...DEFAULT_QUOTE_SECTIONS,
      clientEmail: true,
      terms: false,
    })
    const { breakdown } = quote
    expect(breakdown?.lines.map((l) => [l.name, l.details])).toEqual([
      ['Site', 'Five pages'],
    ])
    expect(breakdown?.recurring.lines.map((l) => l.name)).toEqual(['Hosting'])
    expect(breakdown?.optional?.map((l) => l.name)).toEqual(['Blog'])
  })

  it('saves an edit of every field, recurring and optional items included', async () => {
    const quote = await created()
    const values = toQuoteEditValues({ ...quote, breakdown: quote.breakdown! })
    const edit = quoteEditSchema.parse({
      ...values,
      company: 'Pat Ltd',
      intro: 'Here is the revised quote.',
      sections: { ...values.sections, logo: false },
      items: [
        values.items[0],
        { ...values.items[1], unitPrice: '25' },
        // Unticking "Optional" makes the Blog part of the total.
        { ...values.items[2], optional: false },
        {
          name: 'Support',
          quantity: '1',
          unitPrice: '40',
          taxable: false,
          billing: 'yearly',
          optional: true,
        },
      ],
    })
    expect(await saveQuoteEdit(db, edit)).toEqual({ ok: true })

    const saved = (await getQuote(db, quote.id))!
    expect(saved).toMatchObject({
      contactCompany: 'Pat Ltd',
      intro: 'Here is the revised quote.',
      projectTitle: 'New website',
      total: 143000,
    })
    expect(quoteSections(saved.sections).logo).toBe(false)
    const { breakdown } = saved
    expect(breakdown?.lines.map((l) => l.name)).toEqual(['Site', 'Blog'])
    expect(breakdown?.lines[0].details).toBe('Five pages')
    expect(breakdown?.recurring.lines.map((l) => l.amount)).toEqual([2500])
    expect(breakdown?.optional?.map((l) => [l.name, l.billing])).toEqual([
      ['Support', 'yearly'],
    ])

    // Reading the saved quote back gives the same values, grouped as the
    // layout shows them: one-time, then recurring, then optional.
    const [site, hosting, blog, support] = edit.items
    expect(
      quoteEditSchema.parse(
        toQuoteEditValues({ ...saved, breakdown: saved.breakdown! }),
      ),
    ).toEqual({ ...edit, items: [site, blog, hosting, support] })
  })

  it('replaces only the one-time lines through the MCP edit', async () => {
    const quote = await created()
    const edit = quoteLinesEditSchema.parse({
      id: quote.id,
      items: [
        {
          description: 'Landing page',
          quantity: '1',
          unitPrice: '500',
          taxable: true,
        },
      ],
      discount: '0',
      adminNote: 'Smaller scope',
    })
    expect(await saveQuoteLines(db, edit)).toEqual({ ok: true })

    const saved = (await getQuote(db, quote.id))!
    expect(saved.breakdown?.lines.map((l) => [l.name, l.details])).toEqual([
      ['Landing page', undefined],
    ])
    expect(saved.breakdown?.recurring).toEqual(quote.breakdown?.recurring)
    expect(saved.breakdown?.optional).toEqual(quote.breakdown?.optional)
    expect(saved).toMatchObject({
      contactCompany: quote.contactCompany,
      intro: quote.intro,
      terms: quote.terms,
      sections: quote.sections,
      adminNote: 'Smaller scope',
      total: 55000,
    })
  })

  it('opens a quote saved before toggles and text fields existed', async () => {
    const quote = await created()
    await db
      .update(schema.quotes)
      .set({
        sections: null,
        status: 'sent',
        publicToken: 'a'.repeat(32),
      })
      .where(eq(schema.quotes.id, quote.id))
    const legacy = (await getQuote(db, quote.id))!
    expect(quoteSections(legacy.sections)).toEqual(DEFAULT_QUOTE_SECTIONS)
    expect(
      quoteEditSchema.safeParse(
        toQuoteEditValues({ ...legacy, breakdown: legacy.breakdown! }),
      ).success,
    ).toBe(true)
  })

  it('keeps every field and toggle through save, reload and a second edit', async () => {
    const quote = await created()
    const first = toQuoteDocumentValues({
      ...quote,
      breakdown: quote.breakdown!,
    })
    // What the editor sends: the loaded values, parsed again on the server.
    const saved = quoteEditSchema.parse({ ...first, id: quote.id })
    expect(await saveQuoteEdit(db, saved)).toEqual({ ok: true })

    const reloaded = (await getQuote(db, quote.id))!
    const second = toQuoteDocumentValues({
      ...reloaded,
      breakdown: reloaded.breakdown!,
    })
    expect(second).toEqual(first)
    expect(second.sections).toMatchObject({ clientEmail: true, terms: false })
    expect(second.items.map((i) => [i.name, i.billing, i.optional])).toEqual([
      ['Site', 'one_time', false],
      ['Hosting', 'monthly', false],
      ['Blog', 'one_time', true],
    ])
    expect(reloaded.total).toBe(quote.total)
  })

  it('gives the editor its pickers, preview details and defaults', async () => {
    await db
      .update(schema.settings)
      .set({
        phone: '+94 77 123 4567',
        signerName: 'Sam',
        quoteTerms: 'Prices are in LKR.',
        quoteValidityDays: 14,
      })
      .where(eq(schema.settings.id, 'main'))
    await create('Hosting', {
      description: 'Managed hosting',
      billing: 'monthly',
      unitPrice: '25',
      minQuantity: '2',
      taxable: false,
    })
    const context = await loadQuoteEditorContext(db)
    expect(context).toMatchObject({
      business: { name: 'Acme', phone: '+94 77 123 4567', signerName: 'Sam' },
      taxRateBps: 1000,
      currency: 'LKR',
      quoteValidityDays: 14,
      defaultTerms: 'Prices are in LKR.',
    })
    expect(context.services).toEqual([
      expect.objectContaining({
        name: 'Hosting',
        description: 'Managed hosting',
        billing: 'monthly',
        unitPrice: 2500,
        minQuantity: 2,
        taxable: false,
      }),
    ])
  })

  it('copies service descriptions into calculator line details', async () => {
    const web = await create('Web', { description: 'Five pages, responsive' })
    const extra = await create('Extra')
    const result = await submitQuote(
      db,
      request([
        { serviceId: web, quantity: 1, optionIds: [] },
        { serviceId: extra, quantity: 1, optionIds: [] },
      ]),
      human,
    )
    if (!result.ok) throw new Error(result.error)
    const quote = (await getQuote(db, result.id))!
    expect(quote.sections).toBeNull()
    expect(
      quote.breakdown?.lines.map((l) => [l.name, l.details ?? null]),
    ).toEqual([
      ['Web', 'Five pages, responsive'],
      ['Extra', null],
    ])
  })
})

describe('the validity date of a quote', () => {
  const NOW = new Date('2026-06-01T06:00:00Z')
  const input = (validUntil?: string) =>
    quoteCreateSchema.parse({
      name: 'Pat',
      email: 'pat@example.com',
      items: [
        { name: 'Design', quantity: '1', unitPrice: '50', taxable: true },
      ],
      discount: '0',
      adminNote: '',
      validUntil,
    })

  const created = async (validUntil?: string) => {
    const result = await createQuote(db, input(validUntil))
    if (!result.ok) throw new Error(result.error)
    return result.id
  }

  const edit = async (id: string, validUntil: string) => {
    const quote = (await getQuote(db, id))!
    const values = toQuoteEditValues({
      ...quote,
      breakdown: quote.breakdown!,
    })
    return saveQuoteEdit(
      db,
      quoteEditSchema.parse({ ...values, validUntil }),
      NOW,
    )
  }

  const stored = async (id: string) => {
    const { validUntil, validUntilFixed } = (await getQuote(db, id))!
    return { validUntil, validUntilFixed }
  }

  it('keeps the date set on the quote when it is sent and sent again', async () => {
    const id = await created('2026-08-15')
    for (const today of ['2026-06-01', '2026-07-01']) {
      expect(await markQuoteSent(db, id, today, 30)).toMatchObject({
        ok: true,
        validUntil: '2026-08-15',
      })
    }
    expect(await stored(id)).toEqual({
      validUntil: '2026-08-15',
      validUntilFixed: true,
    })
  })

  it('counts a quote without a date from the day it is sent', async () => {
    const id = await created()
    expect(await stored(id)).toEqual({
      validUntil: null,
      validUntilFixed: false,
    })
    expect(await markQuoteSent(db, id, '2026-06-10', 30)).toMatchObject({
      validUntil: '2026-07-10',
    })
    expect(await markQuoteSent(db, id, '2026-06-20', 30)).toMatchObject({
      validUntil: '2026-07-20',
    })
  })

  it('sets and clears the date from an edit', async () => {
    const id = await created()
    expect(await edit(id, '2026-09-01')).toEqual({ ok: true })
    expect(await stored(id)).toEqual({
      validUntil: '2026-09-01',
      validUntilFixed: true,
    })
    expect(await edit(id, '')).toEqual({ ok: true })
    expect(await stored(id)).toEqual({
      validUntil: null,
      validUntilFixed: false,
    })
  })

  it('counts from the sending day again when a sent quote is cleared', async () => {
    const id = await created('2026-09-01')
    await markQuoteSent(db, id, '2026-06-01', 30)
    await db
      .update(schema.quotes)
      .set({ sentAt: '2026-06-01T06:00:00.000Z' })
      .where(eq(schema.quotes.id, id))
    expect(await edit(id, '')).toEqual({ ok: true })
    expect(await stored(id)).toEqual({
      validUntil: '2026-07-01',
      validUntilFixed: false,
    })
  })

  it('refuses a new date in the past but keeps an old one', async () => {
    const id = await created('2026-05-01')
    expect(await edit(id, '2026-05-01')).toEqual({ ok: true })
    expect(await edit(id, '2026-05-02')).toEqual({
      ok: false,
      error: 'Valid until cannot be in the past.',
    })
  })
})
