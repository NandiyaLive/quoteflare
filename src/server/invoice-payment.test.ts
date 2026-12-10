import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createDb, schema, type Db } from '#/db'
import type { InvoiceStatus } from '#/db/schema'
import { createTestD1 } from '#/db/test-db'
import { isCuid } from '#/lib/id'
import {
  invoiceSchema,
  invoiceStatusChangeSchema,
  markPaidChange,
  markPaidFormProblem,
  type InvoiceFormValues,
  type MarkPaidForm,
} from '#/lib/invoices'
import {
  applyStatusChange,
  batch,
  changeInvoiceStatus,
  createInvoice,
  getInvoice,
  listInvoiceEvents,
  markInvoicePaid,
  setAdvancePaid,
  statusEvent,
  statusUpdate,
  updateInvoice,
} from './invoices'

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
  await db.delete(schema.clients)
  await db.delete(schema.settings)
  await db.insert(schema.settings).values({
    id: 'main',
    businessName: 'Studio',
    currency: 'LKR',
    nextInvoiceNumber: 1,
  })
  const [client] = await db
    .insert(schema.clients)
    .values({ name: 'Acme' })
    .returning()
  clientId = client.id
})

const form = (extra: Partial<InvoiceFormValues> = {}): InvoiceFormValues => ({
  clientId,
  issueDate: '2026-12-01',
  dueDate: '2026-12-15',
  taxRate: '0',
  discount: '0',
  advance: '30',
  items: [
    {
      description: 'Design',
      details: 'Home page and two inner pages',
      quantity: '1',
      unitPrice: '450.00',
    },
  ],
  ...extra,
})

const create = async (extra: Partial<InvoiceFormValues> = {}) => {
  const result = await createInvoice(db, invoiceSchema.parse(form(extra)))
  if (!result.ok) throw new Error(result.error)
  return result.id
}

const setStatus = (id: string, status: InvoiceStatus) =>
  db.update(schema.invoices).set({ status }).where(eq(schema.invoices.id, id))

const invoiceOf = async (id: string) => (await getInvoice(db, id))!.invoice

const eventTypes = async (id: string) =>
  (await listInvoiceEvents(db, id)).map((event) => event.type).reverse()

describe('item details', () => {
  it('are stored on create, kept on edit and read back in order', async () => {
    const id = await create()
    expect((await getInvoice(db, id))!.items[0].details).toBe(
      'Home page and two inner pages',
    )

    await updateInvoice(
      db,
      id,
      invoiceSchema.parse(
        form({
          items: [
            { description: 'Design', quantity: '1', unitPrice: '450' },
            {
              description: 'Build',
              details: 'Six pages',
              quantity: '2',
              unitPrice: '100',
            },
          ],
        }),
      ),
    )
    expect(
      (await getInvoice(db, id))!.items.map((item) => [
        item.description,
        item.details,
      ]),
    ).toEqual([
      ['Design', ''],
      ['Build', 'Six pages'],
    ])
  })

  it('have the same 2000 character limit as quote item details', () => {
    const item = { description: 'Design', quantity: '1', unitPrice: '1' }
    expect(
      invoiceSchema.safeParse(
        form({ items: [{ ...item, details: 'x'.repeat(2000) }] }),
      ).success,
    ).toBe(true)
    expect(
      invoiceSchema.safeParse(
        form({ items: [{ ...item, details: 'x'.repeat(2001) }] }),
      ).success,
    ).toBe(false)
  })
})

describe('marking an invoice paid', () => {
  it('records the date, method and reference', async () => {
    const id = await create()
    await setStatus(id, 'sent')

    const result = await markInvoicePaid(
      db,
      id,
      { paidOn: '2026-12-08', method: 'bank_transfer', reference: ' TX-42 ' },
      TODAY,
    )
    expect(result).toMatchObject({ ok: true, status: 'paid' })
    expect(await invoiceOf(id)).toMatchObject({
      status: 'paid',
      paidOn: '2026-12-08',
      paymentMethod: 'bank_transfer',
      paymentReference: 'TX-42',
    })
    const [event] = await listInvoiceEvents(db, id)
    expect(event).toMatchObject({
      type: 'paid',
      detail: '2026-12-08, Bank transfer, ref TX-42',
    })
  })

  it('uses today when no date is given, and needs no method', async () => {
    const id = await create()
    await setStatus(id, 'overdue')
    expect(
      (await changeInvoiceStatus(db, id, 'paid', { today: TODAY })).ok,
    ).toBe(true)
    expect(await invoiceOf(id)).toMatchObject({
      paidOn: TODAY,
      paymentMethod: null,
      paymentReference: '',
    })
  })

  it('accepts the issue date and today as the paid date', async () => {
    for (const paidOn of ['2026-12-01', TODAY]) {
      const id = await create()
      await setStatus(id, 'sent')
      expect((await markInvoicePaid(db, id, { paidOn }, TODAY)).ok).toBe(true)
    }
  })

  it.each([
    ['2026-11-30', 'The paid date cannot be before the issue date.'],
    ['2026-12-11', 'The paid date cannot be in the future.'],
    ['2026-02-30', 'Enter the paid date as YYYY-MM-DD.'],
    ['10/12/2026', 'Enter the paid date as YYYY-MM-DD.'],
  ])('refuses the paid date %s', async (paidOn, error) => {
    const id = await create()
    await setStatus(id, 'sent')
    expect(await markInvoicePaid(db, id, { paidOn }, TODAY)).toEqual({
      ok: false,
      error,
    })
    expect(await invoiceOf(id)).toMatchObject({ status: 'sent', paidOn: null })
    expect(await listInvoiceEvents(db, id)).toHaveLength(1)
  })

  it('refuses a method outside the list and a long reference', async () => {
    const id = await create()
    await setStatus(id, 'sent')
    const refuse = (payment: object) =>
      markInvoicePaid(db, id, payment as never, TODAY)
    expect((await refuse({ method: 'crypto' })).ok).toBe(false)
    expect((await refuse({ reference: 'x'.repeat(201) })).ok).toBe(false)
    expect((await invoiceOf(id)).status).toBe('sent')
  })

  it('refuses a draft, a void and an already paid invoice', async () => {
    for (const status of ['draft', 'void', 'paid'] as const) {
      const id = await create()
      await setStatus(id, status)
      expect((await markInvoicePaid(db, id, {}, TODAY)).ok).toBe(false)
    }
  })

  it('clears the paid date, method and reference on a move back to sent', async () => {
    const id = await create()
    await setStatus(id, 'sent')
    await markInvoicePaid(
      db,
      id,
      { paidOn: '2026-12-09', method: 'cash', reference: 'R1' },
      TODAY,
    )

    expect((await changeInvoiceStatus(db, id, 'sent')).ok).toBe(true)
    expect(await invoiceOf(id)).toMatchObject({
      status: 'sent',
      paidOn: null,
      paymentMethod: null,
      paymentReference: '',
    })
    expect((await listInvoiceEvents(db, id))[0].type).toBe('unpaid')
  })

  it('keeps an invoice paid before the date was recorded with a null date', async () => {
    const id = await create()
    await setStatus(id, 'paid')
    expect(await invoiceOf(id)).toMatchObject({ status: 'paid', paidOn: null })
  })

  it('takes payment fields in a status change only for paid', () => {
    const change = { id: 'x', paidOn: TODAY, paymentMethod: 'card' }
    expect(
      invoiceStatusChangeSchema.safeParse({ ...change, status: 'paid' })
        .success,
    ).toBe(true)
    expect(
      invoiceStatusChangeSchema.safeParse({ ...change, status: 'void' })
        .success,
    ).toBe(false)
  })
})

describe('the mark paid action', () => {
  const form = (extra: Partial<MarkPaidForm> = {}): MarkPaidForm => ({
    paidOn: '2026-12-09',
    method: 'cheque',
    reference: ' CHQ 1001 ',
    ...extra,
  })

  it('records the date, method and reference from the dialog', async () => {
    const id = await create()
    await setStatus(id, 'sent')
    const result = await applyStatusChange(
      db,
      markPaidChange(id, form(), TODAY),
    )
    expect(result).toMatchObject({ ok: true, status: 'paid' })
    expect(await invoiceOf(id)).toMatchObject({
      paidOn: '2026-12-09',
      paymentMethod: 'cheque',
      paymentReference: 'CHQ 1001',
    })
    expect((await listInvoiceEvents(db, id))[0]).toMatchObject({
      type: 'paid',
      detail: '2026-12-09, Cheque, ref CHQ 1001',
    })
  })

  it('is undone by Undo paid, which clears the three fields', async () => {
    const id = await create()
    await setStatus(id, 'overdue')
    await applyStatusChange(db, markPaidChange(id, form(), TODAY))
    const undo = invoiceStatusChangeSchema.parse({ id, status: 'sent' })
    expect((await applyStatusChange(db, undo)).ok).toBe(true)
    expect(await invoiceOf(id)).toMatchObject({
      status: 'sent',
      paidOn: null,
      paymentMethod: null,
      paymentReference: '',
    })
  })

  it('refuses a date the server would refuse, even past the dialog', async () => {
    const id = await create()
    await setStatus(id, 'sent')
    const result = await applyStatusChange(
      db,
      markPaidChange(id, form({ paidOn: '2026-12-11' }), TODAY),
    )
    expect(result).toEqual({
      ok: false,
      error: 'The paid date cannot be in the future.',
    })
    expect((await invoiceOf(id)).status).toBe('sent')
  })

  it('accepts the dialog defaults once a method is chosen', () => {
    expect(markPaidFormProblem(form(), '2026-12-01', TODAY)).toBeNull()
  })

  it.each([
    [{ paidOn: '2026-11-30' }, 'paidOn', 'before the issue date'],
    [{ paidOn: '2026-12-11' }, 'paidOn', 'in the future'],
    [{ paidOn: '' }, 'paidOn', 'YYYY-MM-DD'],
    [{ method: '' as const }, 'method', 'Choose how'],
    [{ reference: 'x'.repeat(201) }, 'reference', '200 characters'],
  ])('checks the dialog fields %o before sending', (extra, field, text) => {
    const problem = markPaidFormProblem(form(extra), '2026-12-01', TODAY)
    expect(problem?.field).toBe(field)
    expect(problem?.message).toContain(text)
  })
})

describe('invoice events', () => {
  it('writes created on create and edited on each draft edit', async () => {
    const id = await create()
    await updateInvoice(db, id, invoiceSchema.parse(form({ notes: 'Hi' })))
    expect(await eventTypes(id)).toEqual(['created', 'edited'])
    expect(isCuid((await listInvoiceEvents(db, id))[0].id)).toBe(true)
  })

  it('writes no event for a refused edit', async () => {
    const id = await create()
    await setStatus(id, 'sent')
    expect((await updateInvoice(db, id, invoiceSchema.parse(form()))).ok).toBe(
      false,
    )
    expect(await eventTypes(id)).toEqual(['created'])
  })

  it.each([
    ['draft', 'sent', 'sent'],
    ['draft', 'void', 'voided'],
    ['sent', 'paid', 'paid'],
    ['sent', 'overdue', 'overdue'],
    ['sent', 'void', 'voided'],
    ['overdue', 'paid', 'paid'],
    ['overdue', 'void', 'voided'],
    ['paid', 'sent', 'unpaid'],
  ] as const)(
    'writes exactly one %s to %s event: %s',
    async (from, to, type) => {
      const id = await create()
      await setStatus(id, from)
      expect((await changeInvoiceStatus(db, id, to, { today: TODAY })).ok).toBe(
        true,
      )
      expect(await eventTypes(id)).toEqual(['created', type])
    },
  )

  it.each([
    ['draft', 'paid'],
    ['sent', 'draft'],
    ['overdue', 'sent'],
    ['void', 'sent'],
  ] as const)('writes no event for a refused %s to %s', async (from, to) => {
    const id = await create()
    await setStatus(id, from)
    expect((await changeInvoiceStatus(db, id, to)).ok).toBe(false)
    expect(await eventTypes(id)).toEqual(['created'])
  })

  it('writes no event when the status changed after it was read', async () => {
    const id = await create()
    // The caller read `sent`, then another writer voided the invoice.
    await setStatus(id, 'void')
    const [, updated] = await batch(db, [
      statusEvent(db, id, 'sent', 'paid'),
      statusUpdate(db, id, 'sent', 'paid', ''),
    ])
    expect(updated).toEqual([])
    expect(await eventTypes(id)).toEqual(['created'])
  })

  it('writes advance_paid and advance_unpaid', async () => {
    const id = await create()
    await setStatus(id, 'sent')
    await setAdvancePaid(db, id, true)
    await setAdvancePaid(db, id, false)
    expect(await eventTypes(id)).toEqual([
      'created',
      'advance_paid',
      'advance_unpaid',
    ])
  })

  it('writes no advance event for a refused change', async () => {
    const id = await create()
    expect((await setAdvancePaid(db, id, true)).ok).toBe(false)
    expect(await eventTypes(id)).toEqual(['created'])
  })

  it('are deleted with their invoice', async () => {
    const id = await create()
    await db.delete(schema.invoices).where(eq(schema.invoices.id, id))
    expect(await db.select().from(schema.invoiceEvents)).toEqual([])
  })
})
