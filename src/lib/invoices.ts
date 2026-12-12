import { z } from 'zod'
import {
  invoiceStatuses,
  paymentMethods,
  type InvoiceEventType,
  type InvoiceStatus,
  type PaymentMethod,
} from '#/db/schema'
import {
  bpsToPercent,
  decimalToMinor,
  minorToDecimal,
  percentToBps,
} from './decimal'
import { formatLongDate } from './format'
import { calculatePrice, type PricingService } from './pricing'

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  paid: 'Paid',
  overdue: 'Overdue',
  void: 'Void',
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
  card: 'Card',
  cheque: 'Cheque',
  online: 'Online',
  other: 'Other',
}

export const INVOICE_EVENT_LABELS: Record<InvoiceEventType, string> = {
  created: 'Created',
  edited: 'Edited',
  sent: 'Marked as sent',
  emailed: 'Emailed to the client',
  reminded: 'Reminder sent',
  viewed: 'Viewed by the client',
  overdue: 'Marked as overdue',
  paid: 'Marked as paid',
  unpaid: 'Moved back to sent',
  voided: 'Voided',
  advance_paid: 'Advance marked as paid',
  advance_unpaid: 'Advance marked as unpaid',
}

/** The event a move to each status writes. Drafts are never moved back to. */
export const STATUS_EVENTS: Record<
  Exclude<InvoiceStatus, 'draft'>,
  InvoiceEventType
> = {
  sent: 'sent',
  overdue: 'overdue',
  paid: 'paid',
  void: 'voided',
}

export const INVOICE_STATUS_OPTIONS = invoiceStatuses.map((value) => ({
  value,
  label: INVOICE_STATUS_LABELS[value],
}))

export const INVOICE_TRANSITIONS: Record<InvoiceStatus, InvoiceStatus[]> = {
  draft: ['sent', 'void'],
  sent: ['paid', 'overdue', 'void'],
  overdue: ['paid', 'void'],
  paid: ['sent'],
  void: [],
}

export const EMAILABLE_STATUSES: InvoiceStatus[] = ['draft', 'sent', 'overdue']

export const canTransition = (from: InvoiceStatus, to: InvoiceStatus) =>
  INVOICE_TRANSITIONS[from].includes(to)

export const invoiceStatusChangeSchema = z
  .strictObject({
    id: z.string().min(1).max(64),
    status: z.enum(invoiceStatuses),
    // For a move to paid only. The date defaults to today.
    paidOn: z.string().max(10).optional(),
    paymentMethod: z.enum(paymentMethods).optional(),
    paymentReference: z.string().max(1000).optional(),
    // The caller's date, `YYYY-MM-DD`, which the paid date cannot be after.
    today: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .refine(
    (change) =>
      change.status === 'paid' ||
      (change.paidOn === undefined &&
        change.paymentMethod === undefined &&
        change.paymentReference === undefined),
    {
      path: ['status'],
      message: 'A paid date, method or reference goes only with paid.',
    },
  )

/** The payment fields of a status change, as `changeInvoiceStatus` takes them. */
export const paymentOf = (change: {
  paidOn?: string
  paymentMethod?: PaymentMethod
  paymentReference?: string
}): InvoicePaymentInput => ({
  paidOn: change.paidOn,
  method: change.paymentMethod ?? null,
  reference: change.paymentReference ?? '',
})

export const MAX_PAYMENT_REFERENCE = 200

/** How an invoice was paid. The paid date defaults to today. */
export const invoicePaymentSchema = z.strictObject({
  paidOn: z.string().optional(),
  method: z.enum(paymentMethods).nullable().default(null),
  reference: z
    .string()
    .trim()
    .max(
      MAX_PAYMENT_REFERENCE,
      `Reference must be ${MAX_PAYMENT_REFERENCE} characters or fewer`,
    )
    .default(''),
})

export type InvoicePaymentInput = z.input<typeof invoicePaymentSchema>

export const advancePaidSchema = z.strictObject({
  id: z.string().min(1).max(64),
  paid: z.boolean(),
})

export const duplicateInvoiceSchema = z.strictObject({
  id: z.string().min(1).max(64),
  // The caller's date, `YYYY-MM-DD`, which the copy is issued on.
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})

export const invoiceIdSchema = z.strictObject({
  id: z.string().min(1).max(64),
})

export const MAX_INVOICE_ITEMS = 50
export const MIN_ADVANCE_PERCENT = 1
export const MAX_ADVANCE_PERCENT = 99

export const toIsoDate = (date: Date) => date.toISOString().slice(0, 10)

type DueInvoice = { status: InvoiceStatus; dueDate: string }

/** Marked overdue, or sent and past its due date. */
export const isInvoiceOverdue = (invoice: DueInvoice, today: string) =>
  invoice.status === 'overdue' ||
  (invoice.status === 'sent' && invoice.dueDate < today)

/** Whole days past the due date of an overdue invoice, otherwise 0. */
export const daysOverdue = (invoice: DueInvoice, today: string) =>
  isInvoiceOverdue(invoice, today)
    ? Math.max(
        0,
        Math.round(
          (Date.parse(`${today}T00:00:00Z`) -
            Date.parse(`${invoice.dueDate}T00:00:00Z`)) /
            86_400_000,
        ),
      )
    : 0

const days = (count: number) => (count === 1 ? '1 day' : `${count} days`)

const daysUntil = (date: string, today: string) =>
  Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
      86_400_000,
  )

/**
 * "in 8 days" or "3 days late" beside the due date of an invoice still waiting
 * for payment. Empty for every other status.
 */
export function dueRelative(invoice: DueInvoice, today: string) {
  if (invoice.status !== 'sent' && invoice.status !== 'overdue') return ''
  const left = daysUntil(invoice.dueDate, today)
  if (left < 0) return `${days(-left)} late`
  return left === 0 ? 'today' : `in ${days(left)}`
}

/** Where an invoice stands, as the public page tells the client. */
export function invoiceNotice(
  invoice: DueInvoice & { paidOn: string | null },
  today: string,
) {
  const { status, dueDate, paidOn } = invoice
  if (status === 'void') return 'Void'
  if (status === 'paid') {
    return paidOn ? `Paid on ${formatLongDate(paidOn)}` : 'Paid'
  }
  const left = daysUntil(dueDate, today)
  if (left < 0) return `Overdue by ${days(-left)}`
  if (left === 0) return 'Due today'
  return `Due ${formatLongDate(dueDate)}, in ${days(left)}`
}

const isRealDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && toIsoDate(date) === value
}

export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date')
  .refine(isRealDate, 'Enter a valid date')

/** Why a paid date cannot be recorded, or null. */
export function paidOnProblem(
  paidOn: string,
  issueDate: string,
  today: string,
) {
  if (!dateSchema.safeParse(paidOn).success) {
    return 'Enter the paid date as YYYY-MM-DD.'
  }
  if (paidOn < issueDate) {
    return 'The paid date cannot be before the issue date.'
  }
  if (paidOn > today) return 'The paid date cannot be in the future.'
  return null
}

/** What the Mark paid dialog collects. */
export type MarkPaidForm = {
  paidOn: string
  method: PaymentMethod | ''
  reference: string
}

/** Why the Mark paid dialog cannot be submitted yet, and which field it is about. */
export function markPaidFormProblem(
  form: MarkPaidForm,
  issueDate: string,
  today: string,
): { field: keyof MarkPaidForm; message: string } | null {
  const dateProblem = paidOnProblem(form.paidOn, issueDate, today)
  if (dateProblem) return { field: 'paidOn', message: dateProblem }
  if (!form.method) {
    return { field: 'method', message: 'Choose how the invoice was paid.' }
  }
  if (form.reference.trim().length > MAX_PAYMENT_REFERENCE) {
    return {
      field: 'reference',
      message: `Reference must be ${MAX_PAYMENT_REFERENCE} characters or fewer`,
    }
  }
  return null
}

/** The status change the Mark paid dialog sends. */
export const markPaidChange = (id: string, form: MarkPaidForm, today: string) =>
  invoiceStatusChangeSchema.parse({
    id,
    status: 'paid',
    paidOn: form.paidOn,
    paymentMethod: form.method || undefined,
    paymentReference: form.reference.trim(),
    today,
  })

const moneySchema = (max: number, label: string) =>
  z
    .string()
    .trim()
    .regex(
      new RegExp(`^\\d{1,${max}}(\\.\\d{1,2})?$`),
      `${label} must be a number with up to two decimals`,
    )
    .transform(decimalToMinor)

export const invoiceItemSchema = z.strictObject({
  description: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(500, 'Description must be 500 characters or fewer'),
  quantity: z
    .string()
    .trim()
    .regex(/^\d{1,4}$/, 'Enter a whole number')
    .transform(Number)
    .refine((n) => n >= 1, 'Must be 1 or higher'),
  // Same limit as the details of a quote item.
  details: z
    .string()
    .trim()
    .max(2000, 'Details must be 2000 characters or fewer')
    .default(''),
  unitPrice: moneySchema(8, 'Unit price'),
  taxable: z.boolean().default(true),
})

export const invoiceSchema = z
  .strictObject({
    id: z.string().min(1).max(64).optional(),
    clientId: z.string().min(1, 'Choose a client').max(64),
    issueDate: dateSchema,
    dueDate: dateSchema,
    taxRate: z
      .string()
      .trim()
      .regex(
        /^\d{1,3}(\.\d{1,2})?$/,
        'Enter a percentage from 0 to 100 with up to two decimals',
      )
      .transform(percentToBps)
      .refine((bps) => bps <= 10000, 'Tax rate cannot be more than 100%'),
    discount: moneySchema(9, 'Discount'),
    // Percentage billed up front. Empty means no advance.
    advance: z
      .string()
      .trim()
      .default('')
      .refine(
        (value) =>
          value === '' ||
          (/^\d{1,2}(\.\d{1,2})?$/.test(value) &&
            Number(value) >= MIN_ADVANCE_PERCENT &&
            Number(value) <= MAX_ADVANCE_PERCENT),
        `Enter a percentage from ${MIN_ADVANCE_PERCENT} to ${MAX_ADVANCE_PERCENT}, or leave it empty`,
      )
      .transform((value) => (value === '' ? null : percentToBps(value))),
    notes: z
      .string()
      .trim()
      .max(2000, 'Notes must be 2000 characters or fewer')
      .default(''),
    paymentLink: z
      .string()
      .trim()
      .max(2000, 'Payment link must be 2000 characters or fewer')
      .refine((value) => {
        if (value === '') return true
        try {
          return new URL(value).protocol === 'https:'
        } catch {
          return false
        }
      }, 'Enter a full link starting with https://')
      .default(''),
    // Currency the client sees amounts in. Empty means the base currency.
    displayCurrency: z
      .string()
      .trim()
      .default('')
      .refine(
        (value) => value === '' || /^[A-Z]{3}$/.test(value),
        'Choose a currency',
      )
      .transform((value) => (value === '' ? null : value)),
    // Units of the display currency per unit of the base currency.
    displayRate: z
      .string()
      .trim()
      .default('')
      .refine(
        (value) =>
          value === '' ||
          (/^\d{1,9}(\.\d{1,6})?$/.test(value) && Number(value) > 0),
        'Enter a rate above 0 with up to six decimals',
      )
      .transform((value) => (value === '' ? null : Number(value))),
    items: z
      .array(invoiceItemSchema)
      .min(1, 'Add at least one line item')
      .max(MAX_INVOICE_ITEMS, `Use ${MAX_INVOICE_ITEMS} line items or fewer`),
  })
  .refine((invoice) => invoice.dueDate >= invoice.issueDate, {
    path: ['dueDate'],
    message: 'Due date cannot be before the issue date',
  })
  .refine(
    (invoice) =>
      invoice.displayCurrency === null || invoice.displayRate !== null,
    { path: ['displayRate'], message: 'Enter the exchange rate' },
  )

export type InvoiceFormValues = z.input<typeof invoiceSchema>
export type InvoiceData = z.output<typeof invoiceSchema>

export const toInvoiceFormValues = ({
  invoice,
  items,
}: {
  invoice: {
    id: string
    clientId: string
    issueDate: string
    dueDate: string
    taxRateBps: number
    discount: number
    advanceBps: number | null
    notes: string
    paymentLink: string
    displayCurrency: string | null
    displayRate: number | null
  }
  items: {
    description: string
    details: string
    quantity: number
    unitPrice: number
    taxable: boolean
  }[]
}): InvoiceFormValues => ({
  id: invoice.id,
  clientId: invoice.clientId,
  issueDate: invoice.issueDate,
  dueDate: invoice.dueDate,
  taxRate: bpsToPercent(invoice.taxRateBps),
  discount: minorToDecimal(invoice.discount),
  advance: invoice.advanceBps ? bpsToPercent(invoice.advanceBps) : '',
  notes: invoice.notes,
  paymentLink: invoice.paymentLink,
  displayCurrency: invoice.displayCurrency ?? '',
  displayRate: invoice.displayRate === null ? '' : String(invoice.displayRate),
  items: items.map((item) => ({
    description: item.description,
    details: item.details,
    quantity: String(item.quantity),
    unitPrice: minorToDecimal(item.unitPrice),
    taxable: item.taxable,
  })),
})

export const emptyInvoiceItem: InvoiceFormValues['items'][number] = {
  description: '',
  details: '',
  quantity: '1',
  unitPrice: '',
  taxable: true,
}

export type InvoiceTotals = {
  subtotal: number
  discountAmount: number
  taxAmount: number
  total: number
}

type TotalsItem = { quantity: number; unitPrice: number; taxable?: boolean }

/** Every line is a one-time, fixed-price line, taxable unless flagged otherwise. */
export function computeInvoiceTotals(
  items: TotalsItem[],
  taxRateBps: number,
  discount: number,
): InvoiceTotals {
  const services: PricingService[] = items.map((item, index) => ({
    id: String(index),
    name: `Line ${index + 1}`,
    unitPrice: item.unitPrice,
    pricingMode: 'fixed',
    billing: 'one_time',
    minQuantity: 1,
    maxQuantity: null,
    quantityStep: 1,
    taxable: item.taxable ?? true,
    groups: [],
    options: [],
  }))
  const result = calculatePrice({
    services,
    selections: items.map((item, index) => ({
      serviceId: String(index),
      quantity: item.quantity,
      optionIds: [],
    })),
    taxRateBps,
    discount,
  })
  if (!result.ok) {
    throw new Error(
      `Invoice totals could not be calculated: ${result.errors.map((e) => e.code).join(', ')}`,
    )
  }
  const { subtotal, discountAmount, taxAmount, total } = result
  return { subtotal, discountAmount, taxAmount, total }
}

/** Rows that do not parse are skipped. */
export function previewTotals(
  values: Pick<InvoiceFormValues, 'items' | 'taxRate' | 'discount'>,
): InvoiceTotals {
  const items = values.items.flatMap((item) => {
    const quantity = invoiceItemSchema.shape.quantity.safeParse(item.quantity)
    const unitPrice = invoiceItemSchema.shape.unitPrice.safeParse(
      item.unitPrice,
    )
    return quantity.success && unitPrice.success
      ? [
          {
            quantity: quantity.data,
            unitPrice: unitPrice.data,
            taxable: item.taxable ?? true,
          },
        ]
      : []
  })
  const taxRate = invoiceSchema.shape.taxRate.safeParse(values.taxRate)
  const discount = invoiceSchema.shape.discount.safeParse(values.discount)
  return computeInvoiceTotals(
    items,
    taxRate.success ? taxRate.data : 0,
    discount.success ? discount.data : 0,
  )
}

export type InvoiceAdvance = {
  bps: number
  paidAt: string | null
  advanceAmount: number
  balanceAmount: number
}

export function advanceFor(
  total: number,
  advanceBps: number | null,
  advancePaidAt: string | null,
): InvoiceAdvance | null {
  if (!advanceBps) return null
  const advanceAmount = Math.round((total * advanceBps) / 10000)
  return {
    bps: advanceBps,
    paidAt: advancePaidAt,
    advanceAmount,
    balanceAmount: total - advanceAmount,
  }
}

/** What the client still owes: the advance until it is paid, then the balance. */
export function amountDue(
  total: number,
  advanceBps: number | null,
  advancePaidAt: string | null,
): number {
  const advance = advanceFor(total, advanceBps, advancePaidAt)
  if (!advance) return total
  return advance.paidAt ? advance.balanceAmount : advance.advanceAmount
}

export const addDays = (date: string, days: number) => {
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + days)
  return toIsoDate(next)
}
