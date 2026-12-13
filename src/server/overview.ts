import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { DEFAULT_CURRENCY } from '#/lib/settings'
import type { Db } from '#/db'
import { schema } from '#/db'
import { invoiceStatuses, type InvoiceStatus } from '#/db/schema'
import { isInvoiceOverdue } from '#/lib/invoices'
import { groupTodayLeads } from '#/lib/lead-inputs'
import { localToday } from '#/lib/leads'
import { DEFAULT_TIME_ZONE } from '#/lib/settings'
import { isNewRequest } from '#/lib/quotes'
import { groupBy } from '#/lib/utils'
import { listInvoices, type InvoiceListRow } from './invoices'
import type { QuoteRow } from './quotes'
import { listSchedules, type RecurringRow } from './recurring'

const CHART_MONTHS = 6
const LIST_SIZE = 5

type OverviewInvoice = {
  id: string
  number: string
  clientName: string
  total: number
  dueDate: string
  overdue: boolean
}

type OverviewQuote = {
  id: string
  contactName: string
  total: number
  createdAt: string
}

type OverviewSchedule = {
  id: string
  clientName: string
  interval: RecurringRow['interval']
  nextRunDate: string
  total: number
  autoSend: boolean
}

type OverviewStatus = {
  status: InvoiceStatus
  count: number
  amount: number
}

/** The quote columns the dashboard reads. */
type OverviewQuoteRow = Pick<
  QuoteRow,
  | 'id'
  | 'contactName'
  | 'total'
  | 'createdAt'
  | 'currency'
  | 'status'
  | 'source'
>

type Amount = { amount: number; count: number }

/** Records in the base currency, and those in each other currency apart. */
export type Tally = Amount & { others: (Amount & { currency: string })[] }

export type Overview = {
  currency: string
  outstanding: Tally
  overdue: Tally
  drafts: Tally
  newQuotes: Tally
  leadsDue: number
  months: { month: string; invoiced: number; paid: number }[]
  statuses: OverviewStatus[]
  unpaid: OverviewInvoice[]
  quotes: OverviewQuote[]
  schedules: OverviewSchedule[]
}

const sum = (rows: { total: number }[]) =>
  rows.reduce((acc, row) => acc + row.total, 0)

const tally = (rows: { total: number }[]): Amount => ({
  amount: sum(rows),
  count: rows.length,
})

function tallyByCurrency(
  rows: { currency: string; total: number }[],
  currency: string,
): Tally {
  const others = groupBy(
    rows.filter((row) => row.currency !== currency),
    (row) => row.currency,
  )
  return {
    ...tally(rows.filter((row) => row.currency === currency)),
    others: [...others]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([other, group]) => ({ currency: other, ...tally(group) })),
  }
}

function lastMonths(today: string, count: number) {
  const [year, month] = today.split('-').map(Number)
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(Date.UTC(year, month - 1 - (count - 1 - i), 1))
    return date.toISOString().slice(0, 7)
  })
}

/**
 * Totals in different currencies are never added together. The stat cards
 * list each other currency apart, and the charts and lists only include
 * records in the business currency. Invoices have no paid date, so the chart
 * buckets paid invoices by issue month.
 */
export function buildOverview(input: {
  invoices: InvoiceListRow[]
  quotes: OverviewQuoteRow[]
  schedules: RecurringRow[]
  currency: string
  today: string
  leadsDue?: number
}): Overview {
  const { currency, today } = input
  const inBase = <T extends { currency: string }>(rows: T[]) =>
    rows.filter((row) => row.currency === currency)
  const invoices = inBase(input.invoices)
  const allUnpaid = input.invoices.filter(
    (i) => i.status === 'sent' || i.status === 'overdue',
  )
  const unpaid = inBase(allUnpaid)
  const allRequests = input.quotes.filter(isNewRequest)

  const months = lastMonths(today, CHART_MONTHS).map((month) => {
    const issued = invoices.filter(
      (i) => i.issueDate.startsWith(month) && i.status !== 'draft',
    )
    return {
      month,
      invoiced: sum(issued.filter((i) => i.status !== 'void')),
      paid: sum(issued.filter((i) => i.status === 'paid')),
    }
  })

  const statuses = invoiceStatuses
    .map((status) => ({
      status,
      ...tally(invoices.filter((i) => i.status === status)),
    }))
    .filter((s) => s.count > 0)

  return {
    currency,
    outstanding: tallyByCurrency(allUnpaid, currency),
    overdue: tallyByCurrency(
      allUnpaid.filter((i) => isInvoiceOverdue(i, today)),
      currency,
    ),
    drafts: tallyByCurrency(
      input.invoices.filter((i) => i.status === 'draft'),
      currency,
    ),
    newQuotes: tallyByCurrency(allRequests, currency),
    leadsDue: input.leadsDue ?? 0,
    months,
    statuses,
    unpaid: [...unpaid]
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, LIST_SIZE)
      .map((i) => ({
        id: i.id,
        number: i.number,
        clientName: i.clientName,
        total: i.total,
        dueDate: i.dueDate,
        overdue: isInvoiceOverdue(i, today),
      })),
    quotes: inBase(allRequests)
      .slice(0, LIST_SIZE)
      .map((q) => ({
        id: q.id,
        contactName: q.contactName,
        total: q.total,
        createdAt: q.createdAt,
      })),
    schedules: input.schedules
      .filter((s) => s.active && s.currency === currency)
      .slice(0, LIST_SIZE)
      .map((s) => ({
        id: s.id,
        clientName: s.clientName,
        interval: s.interval,
        nextRunDate: s.nextRunDate,
        total: s.total,
        autoSend: s.autoSend,
      })),
  }
}

export async function loadOverview(
  db: Db,
  now: Date = new Date(),
): Promise<Overview> {
  // One settings read feeds the date, the currency and the recurring totals.
  const settings = await db.query.settings.findFirst({
    columns: { timeZone: true, currency: true, taxRateBps: true },
  })
  const timeZone = settings?.timeZone ?? DEFAULT_TIME_ZONE
  const today = localToday(now, timeZone)
  const [invoices, quotes, schedules, leads] = await Promise.all([
    listInvoices(db),
    // Only new calculator requests reach the dashboard, and only a few columns.
    db
      .select({
        id: schema.quotes.id,
        contactName: schema.quotes.contactName,
        total: schema.quotes.total,
        createdAt: schema.quotes.createdAt,
        currency: schema.quotes.currency,
        status: schema.quotes.status,
        source: schema.quotes.source,
      })
      .from(schema.quotes)
      .where(
        and(
          eq(schema.quotes.status, 'new'),
          eq(schema.quotes.source, 'calculator'),
        ),
      )
      .orderBy(desc(schema.quotes.createdAt), desc(schema.quotes.id)),
    listSchedules(db, undefined, settings),
    db
      .select({
        id: schema.leads.id,
        status: schema.leads.status,
        nextActionOn: schema.leads.nextActionOn,
      })
      .from(schema.leads)
      .where(isNotNull(schema.leads.nextActionOn)),
  ])
  // The same grouping the Today section uses, so the two counts always match.
  const leadsDue = groupTodayLeads(leads, today).reduce(
    (sum, group) => sum + group.leads.length,
    0,
  )
  return buildOverview({
    invoices,
    quotes,
    schedules,
    currency: settings?.currency ?? DEFAULT_CURRENCY,
    today,
    leadsDue,
  })
}
