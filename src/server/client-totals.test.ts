import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import {
  summarizeClientInvoices,
  type ClientTotalsInvoice,
} from '#/lib/clients'
import type { InvoiceStatus } from '#/db/schema'
import { getClientTotals, listClientRows } from './clients'

let db: Db
let dispose: () => Promise<void>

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
})

const invoice = (over: Partial<ClientTotalsInvoice>): ClientTotalsInvoice => ({
  currency: 'LKR',
  status: 'sent',
  issueDate: '2026-11-01',
  paidOn: null,
  total: 10000,
  advanceBps: null,
  advancePaidAt: null,
  ...over,
})

describe('summarizeClientInvoices', () => {
  it('leaves drafts and void invoices out of billed', () => {
    const [lkr] = summarizeClientInvoices([
      invoice({ status: 'draft', total: 500 }),
      invoice({ status: 'void', total: 700 }),
      invoice({ status: 'sent', total: 1000 }),
      invoice({ status: 'overdue', total: 2000 }),
      invoice({ status: 'paid', total: 3000, paidOn: '2026-11-11' }),
    ])
    expect(lkr).toEqual({
      currency: 'LKR',
      billed: 6000,
      paid: 3000,
      outstanding: 3000,
      averageDaysToPay: 10,
      timedPayments: 1,
    })
  })

  it('averages days to pay over invoices with a paid date only', () => {
    const [lkr] = summarizeClientInvoices([
      invoice({
        status: 'paid',
        issueDate: '2026-11-01',
        paidOn: '2026-11-04',
      }),
      invoice({
        status: 'paid',
        issueDate: '2026-11-01',
        paidOn: '2026-11-11',
      }),
      invoice({
        status: 'paid',
        issueDate: '2026-11-01',
        paidOn: '2026-11-11',
      }),
      // Paid before dates were kept.
      invoice({ status: 'paid', paidOn: null }),
    ])
    expect(lkr.averageDaysToPay).toBe(7.7)
    expect(lkr.timedPayments).toBe(3)
    expect(lkr.paid).toBe(40000)
  })

  it('counts a paid advance on an unpaid invoice as paid', () => {
    const [lkr] = summarizeClientInvoices([
      invoice({
        total: 10000,
        advanceBps: 4000,
        advancePaidAt: '2026-11-02T10:00:00.000Z',
      }),
      invoice({ total: 10000, advanceBps: 4000 }),
    ])
    expect(lkr).toMatchObject({ billed: 20000, paid: 4000, outstanding: 16000 })
  })

  it('keeps one set per currency, in alphabetical order', () => {
    const totals = summarizeClientInvoices([
      invoice({ currency: 'USD', total: 100 }),
      invoice({ currency: 'LKR', total: 900, status: 'draft' }),
    ])
    expect(totals.map((sums) => [sums.currency, sums.billed])).toEqual([
      ['LKR', 0],
      ['USD', 100],
    ])
    expect(totals[0].averageDaysToPay).toBeNull()
  })
})

describe('getClientTotals', () => {
  it('matches a count by hand for paid, unpaid and void invoices', async () => {
    const [client, other] = await db
      .insert(schema.clients)
      .values([{ name: 'Acme' }, { name: 'Other' }])
      .returning()
    let serial = 0
    const add = async (
      clientId: string,
      status: InvoiceStatus,
      lines: { quantity: number; unitPrice: number; taxable?: boolean }[],
      extra: Partial<typeof schema.invoices.$inferInsert> = {},
    ) => {
      const [row] = await db
        .insert(schema.invoices)
        .values({
          number: `INV-2026-${String(++serial).padStart(4, '0')}`,
          clientId,
          status,
          issueDate: '2026-11-01',
          dueDate: '2026-11-15',
          currency: 'LKR',
          ...extra,
        })
        .returning()
      await db.insert(schema.invoiceItems).values(
        lines.map((line, index) => ({
          invoiceId: row.id,
          description: `Line ${index + 1}`,
          sortOrder: index,
          ...line,
        })),
      )
    }
    // Paid on day 9: 2 x 5,000 = 10,000, less 1,000 discount, plus 10% tax on
    // the taxable 9,000 = 9,900.
    await add(client.id, 'paid', [{ quantity: 2, unitPrice: 5000 }], {
      discount: 1000,
      taxRateBps: 1000,
      paidOn: '2026-11-10',
    })
    // Paid on day 20, untaxed: 4,000.
    await add(client.id, 'paid', [{ quantity: 1, unitPrice: 4000 }], {
      paidOn: '2026-11-21',
    })
    // Sent with half of 6,000 paid up front.
    await add(client.id, 'sent', [{ quantity: 3, unitPrice: 2000 }], {
      advanceBps: 5000,
      advancePaidAt: '2026-11-02T08:00:00.000Z',
    })
    await add(client.id, 'overdue', [{ quantity: 1, unitPrice: 2500 }])
    await add(client.id, 'void', [{ quantity: 1, unitPrice: 99000 }])
    await add(client.id, 'draft', [{ quantity: 1, unitPrice: 88000 }])
    await add(client.id, 'sent', [{ quantity: 1, unitPrice: 300 }], {
      currency: 'USD',
    })
    await add(other.id, 'sent', [{ quantity: 1, unitPrice: 77000 }])

    expect(await getClientTotals(db, client.id)).toEqual([
      {
        currency: 'LKR',
        billed: 9900 + 4000 + 6000 + 2500,
        paid: 9900 + 4000 + 3000,
        outstanding: 3000 + 2500,
        averageDaysToPay: 14.5,
        timedPayments: 2,
      },
      {
        currency: 'USD',
        billed: 300,
        paid: 0,
        outstanding: 300,
        averageDaysToPay: null,
        timedPayments: 0,
      },
    ])
  })
})

describe('listClientRows', () => {
  it('gives what each client owes in the base currency and their last invoice', async () => {
    await db.delete(schema.settings)
    await db
      .insert(schema.settings)
      .values({ id: 'main', businessName: 'Studio', currency: 'LKR' })
    const [acme] = await db
      .insert(schema.clients)
      .values([{ name: 'Acme' }, { name: 'Quiet' }])
      .returning()
    let serial = 0
    const add = async (
      status: InvoiceStatus,
      issueDate: string,
      unitPrice: number,
      currency = 'LKR',
    ) => {
      const [row] = await db
        .insert(schema.invoices)
        .values({
          number: `INV-${++serial}`,
          clientId: acme.id,
          status,
          issueDate,
          dueDate: '2026-12-31',
          currency,
        })
        .returning()
      await db.insert(schema.invoiceItems).values({
        invoiceId: row.id,
        description: 'Line',
        quantity: 1,
        unitPrice,
        sortOrder: 0,
      })
    }
    await add('sent', '2026-11-01', 5000)
    await add('paid', '2026-11-10', 7000)
    await add('draft', '2026-11-20', 900)
    await add('void', '2026-11-25', 800)
    await add('sent', '2026-11-05', 300, 'USD')

    const rows = await listClientRows(db, { q: '', status: 'all' })
    expect(rows.map((r) => [r.name, r.outstanding, r.lastInvoiceDate])).toEqual(
      [
        ['Acme', 5000, '2026-11-10'],
        ['Quiet', 0, null],
      ],
    )
  })
})
