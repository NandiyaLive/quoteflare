import { describe, expect, it } from 'vitest'
import type { InvoiceListRow } from './invoices'
import { buildOverview } from './overview'
import type { QuoteRow } from './quotes'
import type { RecurringRow } from './recurring'

const invoice = (over: Partial<InvoiceListRow>): InvoiceListRow => ({
  id: over.number ?? 'i',
  number: 'INV-1',
  clientId: 'c',
  clientName: 'Acme',
  clientCompany: '',
  status: 'sent',
  issueDate: '2026-10-01',
  dueDate: '2026-10-15',
  currency: 'LKR',
  displayCurrency: null,
  displayRate: null,
  lastViewedAt: null,
  subtotal: 0,
  discountAmount: 0,
  taxAmount: 0,
  total: 1000,
  ...over,
})

const quote = (over: Partial<QuoteRow>): QuoteRow =>
  ({
    id: 'q',
    contactName: 'Sam',
    contactEmail: 's@x.com',
    message: '',
    selection: [],
    breakdown: null,
    currency: 'LKR',
    total: 500,
    status: 'new',
    source: 'calculator',
    createdAt: '2026-10-20T10:00:00.000Z',
    ...over,
  }) as QuoteRow

const base = { quotes: [], schedules: [], currency: 'LKR', today: '2026-10-27' }

describe('buildOverview', () => {
  it('counts a sent invoice past its due date as overdue', () => {
    const overview = buildOverview({
      ...base,
      invoices: [
        invoice({ number: 'A', status: 'sent', dueDate: '2026-10-20' }),
        invoice({ number: 'B', status: 'sent', dueDate: '2026-11-05' }),
        invoice({ number: 'C', status: 'overdue', dueDate: '2026-09-01' }),
        invoice({ number: 'D', status: 'paid' }),
      ],
    })
    expect(overview.outstanding).toEqual({ amount: 3000, count: 3, others: [] })
    expect(overview.overdue).toEqual({ amount: 2000, count: 2, others: [] })
    expect(overview.unpaid.map((i) => i.number)).toEqual(['C', 'A', 'B'])
  })

  it('keeps records in another currency out of the base totals and lists them apart', () => {
    const overview = buildOverview({
      ...base,
      invoices: [
        invoice({ number: 'A', currency: 'USD', total: 14100000 }),
        invoice({ number: 'B', currency: 'USD', status: 'draft', total: 700 }),
        invoice({ number: 'C', currency: 'EUR', status: 'draft', total: 300 }),
        invoice({ number: 'D', status: 'draft', total: 50 }),
      ],
      quotes: [quote({ currency: 'USD' })],
    })
    expect(overview.outstanding).toEqual({
      amount: 0,
      count: 0,
      others: [{ currency: 'USD', amount: 14100000, count: 1 }],
    })
    expect(overview.drafts).toEqual({
      amount: 50,
      count: 1,
      others: [
        { currency: 'EUR', amount: 300, count: 1 },
        { currency: 'USD', amount: 700, count: 1 },
      ],
    })
    expect(overview.newQuotes).toMatchObject({
      count: 0,
      others: [{ currency: 'USD', amount: 500, count: 1 }],
    })
    expect(overview.unpaid).toEqual([])
    expect(overview.quotes).toEqual([])
  })

  it('leaves quotes the admin created out of the new requests', () => {
    const overview = buildOverview({
      ...base,
      invoices: [],
      quotes: [quote({ source: 'admin' }), quote({ source: 'calculator' })],
    })
    expect(overview.newQuotes.count).toBe(1)
  })

  it('builds six months ending at the current one, across a year boundary', () => {
    const overview = buildOverview({
      ...base,
      today: '2026-02-10',
      invoices: [
        invoice({ number: 'A', status: 'paid', issueDate: '2025-12-30' }),
        invoice({ number: 'B', status: 'sent', issueDate: '2025-12-31' }),
        invoice({ number: 'C', status: 'void', issueDate: '2026-02-01' }),
        invoice({ number: 'D', status: 'draft', issueDate: '2026-02-01' }),
      ],
    })
    expect(overview.months.map((m) => m.month)).toEqual([
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ])
    expect(overview.months[3]).toMatchObject({ invoiced: 2000, paid: 1000 })
    expect(overview.months[5]).toMatchObject({ invoiced: 0, paid: 0 })
  })

  it('lists only new quotes and active schedules', () => {
    const schedule = (over: Partial<RecurringRow>): RecurringRow => ({
      id: 's',
      clientId: 'c',
      clientName: 'Acme',
      clientCompany: '',
      interval: 'monthly',
      nextRunDate: '2026-11-01',
      autoSend: false,
      active: true,
      endDate: null,
      maxRuns: null,
      runCount: 0,
      items: [],
      total: 100,
      currency: 'LKR',
      ...over,
    })
    const overview = buildOverview({
      ...base,
      invoices: [],
      quotes: [quote({ id: 'a' }), quote({ id: 'b', status: 'dismissed' })],
      schedules: [schedule({ id: 'x' }), schedule({ id: 'y', active: false })],
    })
    expect(overview.quotes.map((q) => q.id)).toEqual(['a'])
    expect(overview.schedules.map((s) => s.id)).toEqual(['x'])
  })
})

describe('leadsDue', () => {
  it('defaults to zero and passes the given count through', () => {
    const none = buildOverview({ ...base, invoices: [] })
    expect(none.leadsDue).toBe(0)
    expect(buildOverview({ ...base, invoices: [], leadsDue: 4 }).leadsDue).toBe(
      4,
    )
  })
})
