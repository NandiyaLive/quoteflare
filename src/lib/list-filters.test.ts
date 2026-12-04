import { describe, expect, it } from 'vitest'
import { daysOverdue, isInvoiceOverdue } from './invoices'
import {
  filterLeads,
  inDateRange,
  matchesQuery,
  paginate,
} from './list-filters'

const rows = Array.from({ length: 30 }, (_, i) => i)

describe('paginate', () => {
  it('returns 25 rows by default, with the total of all of them', () => {
    expect(paginate(rows, {})).toMatchObject({
      total: 30,
      limit: 25,
      offset: 0,
    })
    expect(paginate(rows, {}).rows).toHaveLength(25)
  })

  it('applies a limit and offset, past the end included', () => {
    expect(paginate(rows, { limit: 2, offset: 29 }).rows).toEqual([29])
    expect(paginate(rows, { offset: 40 }).rows).toEqual([])
  })
})

describe('matching', () => {
  it('matches part of any value, ignoring case', () => {
    expect(matchesQuery(' ACM ', null, 'Acme')).toBe(true)
    expect(matchesQuery('', 'x')).toBe(true)
    expect(matchesQuery('y', 'x', null)).toBe(false)
  })

  it('compares a timestamp by its date, both ends included', () => {
    const at = '2026-03-10T23:59:00.000Z'
    expect(inDateRange(at, '2026-03-10', '2026-03-10')).toBe(true)
    expect(inDateRange(at, '2026-03-11')).toBe(false)
    expect(inDateRange(at, undefined, '2026-03-09')).toBe(false)
  })

  it('treats a lead without a next action as not due', () => {
    const lead = {
      handle: 'a',
      name: '',
      note: '',
      profileUrl: '',
      status: 'won' as const,
      nextActionOn: null,
      createdAt: '2026-01-01T00:00:00Z',
    }
    expect(filterLeads([lead], { due: true }, '2026-02-01')).toEqual([])
    expect(filterLeads([lead], { due: false }, '2026-02-01')).toEqual([lead])
    expect(filterLeads([lead], { status: 'open' }, '2026-02-01')).toEqual([])
  })
})

describe('overdue invoices', () => {
  const sent = { status: 'sent' as const, dueDate: '2026-03-01' }

  it('counts a sent invoice from the day after its due date', () => {
    expect(isInvoiceOverdue(sent, '2026-03-01')).toBe(false)
    expect(daysOverdue(sent, '2026-03-01')).toBe(0)
    expect(daysOverdue(sent, '2026-04-01')).toBe(31)
  })

  it('counts nothing for paid, and no negative days', () => {
    expect(daysOverdue({ ...sent, status: 'paid' }, '2026-04-01')).toBe(0)
    expect(daysOverdue({ ...sent, status: 'overdue' }, '2026-02-01')).toBe(0)
  })
})
