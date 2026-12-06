import type { InvoiceStatus, LeadStatus, QuoteStatus } from '#/db/schema'
import { daysOverdue, isInvoiceOverdue } from '#/lib/invoices'
import { isDue } from '#/lib/lead-inputs'
import { OPEN_LEAD_STATUSES } from '#/lib/leads'

// Search, filters and paging for lists that are filtered after loading.

export const DEFAULT_PAGE_SIZE = 25
export const MAX_PAGE_SIZE = 100

export type PageInput = { limit?: number; offset?: number }

/** One page of `rows`. `total` counts every row that passed the filters. */
export function paginate<T>(
  rows: T[],
  { limit = DEFAULT_PAGE_SIZE, offset = 0 }: PageInput,
) {
  return {
    total: rows.length,
    limit,
    offset,
    rows: rows.slice(offset, offset + limit),
  }
}

/** Case-insensitive: any of `values` contains `query`. No query matches all. */
export const matchesQuery = (
  query: string | undefined,
  ...values: (string | null)[]
) => {
  const needle = query?.trim().toLowerCase()
  return (
    !needle || values.some((value) => value?.toLowerCase().includes(needle))
  )
}

/**
 * Whether a date or timestamp falls on or between the two dates. Timestamps are
 * compared by their UTC date.
 */
export const inDateRange = (value: string, from?: string, to?: string) => {
  const date = value.slice(0, 10)
  return (!from || date >= from) && (!to || date <= to)
}

export type InvoiceListFilter = {
  query?: string
  status?: InvoiceStatus | 'all'
  clientId?: string
  overdue?: boolean
  minDaysOverdue?: number
  issuedFrom?: string
  issuedTo?: string
  dueFrom?: string
  dueTo?: string
}

export const filterInvoices = <
  T extends {
    number: string
    clientId: string
    clientName: string
    clientCompany: string
    status: InvoiceStatus
    issueDate: string
    dueDate: string
  },
>(
  rows: T[],
  filter: InvoiceListFilter,
  today: string,
) =>
  rows.filter(
    (row) =>
      matchesQuery(
        filter.query,
        row.number,
        row.clientName,
        row.clientCompany,
      ) &&
      (!filter.status ||
        filter.status === 'all' ||
        row.status === filter.status) &&
      (!filter.clientId || row.clientId === filter.clientId) &&
      (filter.overdue === undefined ||
        isInvoiceOverdue(row, today) === filter.overdue) &&
      (filter.minDaysOverdue === undefined ||
        daysOverdue(row, today) >= filter.minDaysOverdue) &&
      inDateRange(row.issueDate, filter.issuedFrom, filter.issuedTo) &&
      inDateRange(row.dueDate, filter.dueFrom, filter.dueTo),
  )

export type QuoteListFilter = {
  query?: string
  status?: QuoteStatus | 'all'
  createdFrom?: string
  createdTo?: string
}

export const filterQuotes = <
  T extends {
    number: string | null
    contactName: string
    contactEmail: string
    status: QuoteStatus
    createdAt: string
  },
>(
  rows: T[],
  filter: QuoteListFilter,
) =>
  rows.filter(
    (row) =>
      matchesQuery(
        filter.query,
        row.number,
        row.contactName,
        row.contactEmail,
      ) &&
      (!filter.status ||
        filter.status === 'all' ||
        row.status === filter.status) &&
      inDateRange(row.createdAt, filter.createdFrom, filter.createdTo),
  )

export type LeadListFilter = {
  query?: string
  status?: LeadStatus | 'open' | 'all'
  due?: boolean
  savedFrom?: string
  savedTo?: string
}

const matchesLeadStatus = (
  status: LeadStatus,
  wanted: LeadListFilter['status'] = 'all',
) => {
  if (wanted === 'all') return true
  if (wanted === 'open') {
    return (OPEN_LEAD_STATUSES as readonly LeadStatus[]).includes(status)
  }
  return status === wanted
}

/** `today` is the date in the lead time zone. */
export const filterLeads = <
  T extends {
    handle: string
    name: string
    note: string
    profileUrl: string
    status: LeadStatus
    nextActionOn: string | null
    createdAt: string
  },
>(
  rows: T[],
  filter: LeadListFilter,
  today: string,
) =>
  rows.filter(
    (row) =>
      matchesQuery(
        filter.query,
        row.handle,
        row.name,
        row.note,
        row.profileUrl,
      ) &&
      matchesLeadStatus(row.status, filter.status) &&
      (filter.due === undefined || isDue(row, today) === filter.due) &&
      inDateRange(row.createdAt, filter.savedFrom, filter.savedTo),
  )
