import { z } from 'zod'
import type { InvoiceStatus } from '#/db/schema'
import { advanceFor } from './invoices'

const CLIENT_STATUS_FILTERS = ['active', 'archived', 'all'] as const

/** Free text, because WhatsApp numbers come in too many formats to check. */
export const phoneSchema = z
  .string()
  .trim()
  .max(40, 'Phone must be 40 characters or fewer')

export const clientSchema = z.strictObject({
  id: z.string().min(1).max(64).optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(120, 'Name must be 120 characters or fewer'),
  company: z
    .string()
    .trim()
    .max(120, 'Company must be 120 characters or fewer'),
  email: z
    .string()
    .trim()
    .max(254, 'Email must be 254 characters or fewer')
    .refine(
      (value) => value === '' || z.email().safeParse(value).success,
      'Enter a valid email address',
    ),
  phone: phoneSchema,
  address: z
    .string()
    .trim()
    .max(500, 'Address must be 500 characters or fewer'),
  notes: z.string().trim().max(5000, 'Notes must be 5000 characters or fewer'),
})

export type ClientFormValues = z.infer<typeof clientSchema>

export const emptyClient: ClientFormValues = {
  name: '',
  company: '',
  email: '',
  phone: '',
  address: '',
  notes: '',
}

export const clientFilterSchema = z.object({
  q: z.string().trim().max(100).catch('').default(''),
  status: z.enum(CLIENT_STATUS_FILTERS).catch('active').default('active'),
})

export type ClientFilter = z.infer<typeof clientFilterSchema>

export const clientArchiveSchema = z.strictObject({
  id: z.string().min(1).max(64),
  archived: z.boolean(),
})

export const toClientFormValues = (
  client: ClientFormValues & { id: string },
): ClientFormValues => ({
  id: client.id,
  name: client.name,
  company: client.company,
  email: client.email,
  phone: client.phone,
  address: client.address,
  notes: client.notes,
})

export type ClientTotalsInvoice = {
  currency: string
  status: InvoiceStatus
  issueDate: string
  paidOn: string | null
  total: number
  advanceBps: number | null
  advancePaidAt: string | null
}

/** A client's totals in one currency. Amounts are minor units. */
export type ClientCurrencyTotals = {
  currency: string
  /** Invoices that are not draft or void. */
  billed: number
  /** Paid invoices in full, plus paid advances on sent and overdue ones. */
  paid: number
  outstanding: number
  /** Issue date to paid date, over invoices with a recorded paid date. */
  averageDaysToPay: number | null
  /** How many invoices the average is taken over. */
  timedPayments: number
}

const BILLED_STATUSES: readonly InvoiceStatus[] = ['sent', 'overdue', 'paid']

const MS_PER_DAY = 24 * 60 * 60 * 1000
const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      MS_PER_DAY,
  )

/**
 * One set of totals for each currency the client has invoices in, in
 * alphabetical order. The average is rounded to one decimal place.
 */
export function summarizeClientInvoices(
  invoices: ClientTotalsInvoice[],
): ClientCurrencyTotals[] {
  const byCurrency = new Map<
    string,
    { billed: number; paid: number; days: number; timed: number }
  >()
  for (const invoice of invoices) {
    const sums = byCurrency.get(invoice.currency) ?? {
      billed: 0,
      paid: 0,
      days: 0,
      timed: 0,
    }
    byCurrency.set(invoice.currency, sums)
    if (!BILLED_STATUSES.includes(invoice.status)) continue
    sums.billed += invoice.total
    if (invoice.status === 'paid') {
      sums.paid += invoice.total
      if (invoice.paidOn) {
        sums.days += daysBetween(invoice.issueDate, invoice.paidOn)
        sums.timed++
      }
    } else if (invoice.advancePaidAt) {
      sums.paid +=
        advanceFor(invoice.total, invoice.advanceBps, invoice.advancePaidAt)
          ?.advanceAmount ?? 0
    }
  }
  return [...byCurrency.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, sums]) => ({
      currency,
      billed: sums.billed,
      paid: sums.paid,
      outstanding: sums.billed - sums.paid,
      averageDaysToPay:
        sums.timed > 0 ? Math.round((sums.days / sums.timed) * 10) / 10 : null,
      timedPayments: sums.timed,
    }))
}
