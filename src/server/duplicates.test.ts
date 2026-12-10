import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import {
  duplicateInvoiceSchema,
  invoiceSchema,
  type InvoiceFormValues,
} from '#/lib/invoices'
import { quoteCreateSchema, quoteSections } from '#/lib/quotes'
import {
  changeInvoiceStatus,
  createInvoice,
  duplicateInvoice,
  getInvoice,
  listInvoiceEvents,
} from './invoices'
import {
  createQuote,
  duplicateQuote,
  getQuote,
  listQuoteEvents,
  markQuoteSent,
} from './quotes'

let db: Db
let dispose: () => Promise<void>
let clientId: string

const TODAY = '2026-12-10'

beforeAll(async () => {
  const test = await createTestD1()
  db = createDb(test.d1)
  dispose = test.dispose
})

afterAll(() => dispose())

beforeEach(async () => {
  await db.delete(schema.invoiceItems)
  await db.delete(schema.invoices)
  await db.delete(schema.quotes)
  await db.delete(schema.clients)
  await db.delete(schema.settings)
  await db.insert(schema.settings).values({
    id: 'main',
    businessName: 'Studio',
    currency: 'LKR',
    approvedCurrencies: ['USD'],
    taxRateBps: 1000,
    paymentTermDays: 21,
    nextInvoiceNumber: 1,
    nextQuoteNumber: 1,
  })
  const [client] = await db
    .insert(schema.clients)
    .values({ name: 'Acme', email: 'acme@example.com' })
    .returning()
  clientId = client.id
})

const invoiceForm = (
  extra: Partial<InvoiceFormValues> = {},
): InvoiceFormValues => ({
  clientId,
  issueDate: '2026-11-01',
  dueDate: '2026-11-15',
  taxRate: '8',
  discount: '25.00',
  advance: '40',
  notes: 'Thanks for the work.',
  paymentLink: 'https://pay.example.com/acme',
  displayCurrency: 'USD',
  displayRate: '0.0033',
  items: [
    {
      description: 'Design',
      details: 'Home page and two inner pages',
      quantity: '1',
      unitPrice: '450.00',
      taxable: true,
    },
    {
      description: 'Hosting',
      details: '',
      quantity: '12',
      unitPrice: '10.50',
      taxable: false,
    },
  ],
  ...extra,
})

const createSource = async (extra: Partial<InvoiceFormValues> = {}) => {
  const result = await createInvoice(
    db,
    invoiceSchema.parse(invoiceForm(extra)),
  )
  if (!result.ok) throw new Error(result.error)
  return result
}

describe('duplicating an invoice', () => {
  it('makes a draft with the next number and the same lines from a paid invoice', async () => {
    const source = await createSource()
    await changeInvoiceStatus(db, source.id, 'sent')
    await changeInvoiceStatus(db, source.id, 'paid', {
      payment: { paidOn: '2026-12-01', method: 'cash', reference: '42' },
      today: TODAY,
    })

    const result = await duplicateInvoice(db, source.id, TODAY)
    if (!result.ok) throw new Error(result.error)
    expect(result.id).not.toBe(source.id)
    expect(source.number).toBe('INV-2026-0001')
    expect(result.number).toBe('INV-2026-0002')

    const original = (await getInvoice(db, source.id))!
    const copy = (await getInvoice(db, result.id))!
    expect(copy.invoice).toMatchObject({
      status: 'draft',
      clientId,
      issueDate: TODAY,
      // 21 days of payment terms from settings.
      dueDate: '2026-12-31',
      currency: 'LKR',
      taxRateBps: 800,
      discount: 2500,
      advanceBps: 4000,
      advancePaidAt: null,
      notes: 'Thanks for the work.',
      paymentLink: 'https://pay.example.com/acme',
      // Not in the list of copied fields.
      displayCurrency: null,
      displayRate: null,
      publicToken: null,
      sentAt: null,
      paidOn: null,
      paymentMethod: null,
      paymentReference: '',
      sourceQuoteId: null,
      viewCount: 0,
    })
    const strip = (items: typeof copy.items) =>
      items.map((item) => ({ ...item, id: undefined }))
    expect(strip(copy.items)).toEqual(strip(original.items))
    expect(copy.items.map((i) => i.id)).not.toEqual(
      original.items.map((i) => i.id),
    )
    expect(copy.totals).toEqual(original.totals)

    // The source is untouched.
    expect(original.invoice).toMatchObject({
      status: 'paid',
      paidOn: '2026-12-01',
      paymentMethod: 'cash',
    })
  })

  it('writes a created event that names the source', async () => {
    const source = await createSource()
    const result = await duplicateInvoice(db, source.id, TODAY)
    if (!result.ok) throw new Error(result.error)
    const events = await listInvoiceEvents(db, result.id)
    expect(events.map((e) => [e.type, e.detail])).toEqual([
      ['created', `Copied from ${source.number}`],
    ])
  })

  it('takes the year of the number from the new issue date', async () => {
    const source = await createSource({
      issueDate: '2025-12-20',
      dueDate: '2025-12-31',
    })
    expect(source.number).toBe('INV-2025-0001')
    const result = await duplicateInvoice(db, source.id, TODAY)
    expect(result).toMatchObject({ ok: true, number: 'INV-2026-0002' })
  })

  it('copies a void invoice and a draft too', async () => {
    const draft = await createSource()
    const voided = await createSource()
    await changeInvoiceStatus(db, voided.id, 'void')
    expect(await duplicateInvoice(db, draft.id, TODAY)).toMatchObject({
      ok: true,
    })
    expect(await duplicateInvoice(db, voided.id, TODAY)).toMatchObject({
      ok: true,
    })
  })

  it('refuses an unknown invoice and an archived client', async () => {
    expect(await duplicateInvoice(db, 'missing', TODAY)).toEqual({
      ok: false,
      error: 'Invoice not found.',
    })
    const source = await createSource()
    await db
      .update(schema.clients)
      .set({ archived: true })
      .where(eq(schema.clients.id, clientId))
    expect(await duplicateInvoice(db, source.id, TODAY)).toMatchObject({
      ok: false,
      error: 'Archived clients cannot be invoiced. Restore the client first.',
    })
    expect(await db.select().from(schema.invoices)).toHaveLength(1)
  })

  it('checks the action input', () => {
    expect(
      duplicateInvoiceSchema.safeParse({ id: 'abc', today: TODAY }).success,
    ).toBe(true)
    expect(
      duplicateInvoiceSchema.safeParse({ id: 'abc', today: '10/12/2026' })
        .success,
    ).toBe(false)
    expect(
      duplicateInvoiceSchema.safeParse({ id: 'abc', today: TODAY, x: 1 })
        .success,
    ).toBe(false)
  })
})

describe('duplicating a quote', () => {
  const createSourceQuote = async () => {
    const result = await createQuote(
      db,
      quoteCreateSchema.parse({
        name: 'Pat',
        email: 'pat@example.com',
        company: 'Pat & Co',
        projectTitle: 'Restaurant website',
        projectSubtitle: 'pat.example.com',
        intro: 'Here is the plan.',
        terms: 'Half up front\nThe rest on launch',
        sections: { ...quoteSections(null), signature: false, logo: false },
        items: [
          {
            name: 'Design',
            details: 'Three pages',
            quantity: '2',
            unitPrice: '50',
            taxable: true,
          },
          {
            name: 'Care plan',
            quantity: '1',
            unitPrice: '20',
            taxable: false,
            billing: 'monthly',
            optional: true,
          },
        ],
        discount: '10',
        adminNote: 'Phone call',
      }),
    )
    if (!result.ok) throw new Error(result.error)
    return result.id
  }

  it('makes an unsent copy of a sent quote with every field, toggle and item', async () => {
    const sourceId = await createSourceQuote()
    const sent = await markQuoteSent(db, sourceId, TODAY, 30)
    expect(sent.ok).toBe(true)

    const result = await duplicateQuote(db, sourceId)
    if (!result.ok) throw new Error(result.error)
    const original = (await getQuote(db, sourceId))!
    const copy = (await getQuote(db, result.id))!

    expect(copy).toMatchObject({
      number: 'QUO-0002',
      status: 'new',
      source: 'admin',
      publicToken: null,
      validUntil: null,
      sentAt: null,
      respondedAt: null,
      viewedAt: null,
      viewCount: 0,
    })
    const kept = [
      'contactName',
      'contactEmail',
      'contactCompany',
      'message',
      'projectTitle',
      'projectSubtitle',
      'intro',
      'terms',
      'sections',
      'selection',
      'breakdown',
      'taxRateBps',
      'adminNote',
      'currency',
      'displayCurrency',
      'displayRate',
      'total',
    ] as const
    for (const key of kept) expect(copy[key]).toEqual(original[key])
    expect(copy.sections).toMatchObject({ signature: false, logo: false })
    expect(copy.breakdown?.lines.map((l) => l.name)).toEqual(['Design'])
    expect(original.status).toBe('sent')
  })

  it('writes a created event that names the source', async () => {
    const sourceId = await createSourceQuote()
    const result = await duplicateQuote(db, sourceId)
    if (!result.ok) throw new Error(result.error)
    const events = await listQuoteEvents(db, result.id)
    expect(events.map((e) => [e.type, e.detail])).toEqual([
      ['created', 'Copied from QUO-0001'],
    ])
    const settings = await db.query.settings.findFirst()
    expect(settings?.nextQuoteNumber).toBe(3)
  })

  it('refuses an unknown quote and one with no stored items', async () => {
    expect(await duplicateQuote(db, 'missing')).toEqual({
      ok: false,
      error: 'Quote not found.',
    })
    const sourceId = await createSourceQuote()
    await db
      .update(schema.quotes)
      .set({ breakdown: null })
      .where(eq(schema.quotes.id, sourceId))
    expect(await duplicateQuote(db, sourceId)).toMatchObject({ ok: false })
    expect(await db.select().from(schema.quotes)).toHaveLength(1)
  })
})
