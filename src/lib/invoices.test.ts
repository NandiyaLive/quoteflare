import { describe, expect, it } from 'vitest'
import { dueRelative, invoiceNotice } from './invoices'

describe('invoiceNotice', () => {
  const notice = (
    status: 'sent' | 'overdue' | 'paid' | 'void',
    dueDate: string,
    paidOn: string | null = null,
  ) => invoiceNotice({ status, dueDate, paidOn }, '2026-12-11')

  it('counts the days to a due date ahead', () => {
    expect(notice('sent', '2026-12-19')).toBe('Due 19 December 2026, in 8 days')
    expect(notice('sent', '2026-12-12')).toBe('Due 12 December 2026, in 1 day')
  })

  it('says when it is due today', () => {
    expect(notice('sent', '2026-12-11')).toBe('Due today')
  })

  it('counts the days overdue, marked by the daily job or not', () => {
    expect(notice('sent', '2026-12-10')).toBe('Overdue by 1 day')
    expect(notice('overdue', '2026-12-08')).toBe('Overdue by 3 days')
  })

  it('gives the paid date when it was recorded', () => {
    expect(notice('paid', '2026-12-01', '2026-12-10')).toBe(
      'Paid on 10 December 2026',
    )
    expect(notice('paid', '2026-12-01')).toBe('Paid')
  })

  it('says void', () => {
    expect(notice('void', '2026-12-01')).toBe('Void')
  })
})

describe('dueRelative', () => {
  const relative = (
    status: 'draft' | 'sent' | 'overdue' | 'paid' | 'void',
    dueDate: string,
  ) => dueRelative({ status, dueDate }, '2026-12-11')

  it('counts days to or past the due date of a waiting invoice', () => {
    expect(relative('sent', '2026-12-19')).toBe('in 8 days')
    expect(relative('sent', '2026-12-11')).toBe('today')
    expect(relative('sent', '2026-12-10')).toBe('1 day late')
    expect(relative('overdue', '2026-12-08')).toBe('3 days late')
  })

  it('says nothing for draft, paid and void invoices', () => {
    for (const status of ['draft', 'paid', 'void'] as const) {
      expect(relative(status, '2026-12-01')).toBe('')
    }
  })
})
