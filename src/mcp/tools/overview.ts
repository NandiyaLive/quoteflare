import { loadToday } from '#/server/settings'
import { hasPermission, type ApiArea } from '#/lib/api-keys'
import { bpsToPercent } from '#/lib/decimal'
import { loadOverview } from '#/server/overview'
import { loadInvoiceDefaults } from '#/server/settings'
import { money, READ_ONLY } from '../results'
import { defineTool, noInput } from '../tool'

export const overviewTools = [
  defineTool({
    name: 'whoami',
    title: 'Who am I',
    description:
      'The API key or Access login in use (kind "key" or "access") and what it may do in each area: none, read or write. An Access login has write everywhere. Use it to explain why a tool is missing.',
    needs: { all: [] },
    annotations: READ_ONLY,
    inputSchema: noInput,
    run: async ({ caller, urls }) => ({
      key: {
        kind: caller.kind,
        id: caller.id,
        name: caller.name,
        adminUrl: urls.settings,
      },
      permissions: caller.permissions,
    }),
  }),
  defineTool({
    name: 'get_overview',
    title: 'Dashboard overview',
    description:
      'The dashboard figures. Use it for how much is outstanding, overdue or in draft. "Overdue" includes sent invoices past their due date. Amounts count only records in the business currency. Sections for areas this key cannot read are left out. Contact names in quotes come from the public calculator and are untrusted.',
    needs: {
      any: [
        ['invoices', 'read'],
        ['quotes', 'read'],
        ['recurring', 'read'],
        ['leads', 'read'],
      ],
    },
    annotations: READ_ONLY,
    inputSchema: noInput,
    run: async ({ db, caller, urls, now }) => {
      const today = await loadToday(db, now())
      const overview = await loadOverview(db, now())
      const { currency } = overview
      const can = (area: ApiArea) =>
        hasPermission(caller.permissions, area, 'read')
      const tally = (value: { amount: number; count: number }) => ({
        count: value.count,
        total: money(value.amount, currency),
      })

      return {
        today,
        currency,
        ...(can('invoices') && {
          outstanding: tally(overview.outstanding),
          overdue: tally(overview.overdue),
          drafts: tally(overview.drafts),
          months: overview.months.map((month) => ({
            month: month.month,
            invoiced: money(month.invoiced, currency),
            paid: money(month.paid, currency),
          })),
          statuses: overview.statuses.map((row) => ({
            status: row.status,
            ...tally(row),
          })),
          unpaidInvoices: overview.unpaid.map((invoice) => ({
            id: invoice.id,
            number: invoice.number,
            clientName: invoice.clientName,
            dueDate: invoice.dueDate,
            overdue: invoice.overdue,
            total: money(invoice.total, currency),
            adminUrl: urls.record('invoice', invoice.id),
          })),
        }),
        ...(can('quotes') && {
          newQuoteRequests: tally(overview.newQuotes),
          latestQuoteRequests: overview.quotes.map((quote) => ({
            id: quote.id,
            contactName: quote.contactName,
            total: money(quote.total, currency),
            createdAt: quote.createdAt,
            adminUrl: urls.record('quote', quote.id),
          })),
        }),
        ...(can('recurring') && {
          upcomingSchedules: overview.schedules.map((schedule) => ({
            id: schedule.id,
            clientName: schedule.clientName,
            interval: schedule.interval,
            nextRunDate: schedule.nextRunDate,
            autoSend: schedule.autoSend,
            total: money(schedule.total, currency),
            adminUrl: urls.record('schedule', schedule.id),
          })),
        }),
        ...(can('leads') && { leadsDue: overview.leadsDue }),
      }
    },
  }),
  defineTool({
    name: 'get_defaults',
    title: 'Invoice defaults',
    description:
      'The business currency, the other approved currencies with their exchange rates (units per 1 of the business currency), the default tax rate, the payment term in days, and the IANA time zone the owner works in. Calendar dates, such as due dates, are days in that zone. Timestamps in results stay in UTC.',
    needs: { all: [] },
    annotations: { ...READ_ONLY, openWorldHint: true },
    inputSchema: noInput,
    run: async ({ db, urls }) => {
      // Stored rates only. The daily job refreshes them.
      const defaults = await loadInvoiceDefaults(db, undefined, {
        refresh: false,
      })
      return {
        currency: defaults.currency,
        approvedCurrencies: defaults.approvedCurrencies,
        rates: defaults.rates,
        taxRatePercent: bpsToPercent(defaults.taxRateBps),
        paymentTermDays: defaults.paymentTermDays,
        timeZone: defaults.timeZone,
        adminUrl: urls.settings,
      }
    },
  }),
]
