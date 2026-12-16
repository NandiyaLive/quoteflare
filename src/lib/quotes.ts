import { z } from 'zod'
import { phoneSchema } from './clients'
import { decimalToMinor, minorToDecimal } from './decimal'
import { createId } from './id'
import { totalsFor } from './pricing'
import {
  quoteStatuses,
  serviceBillings,
  type QuoteStatus,
  type RecurringInterval,
} from '#/lib/enums'
import {
  dateSchema,
  MAX_ADVANCE_PERCENT,
  MIN_ADVANCE_PERCENT,
} from './invoices'
import type { PricedLine, PricingBreakdown } from './pricing'

/**
 * A request from the calculator still waiting for an answer. A quote the
 * owner created and has not sent is not a request.
 */
export const isNewRequest = (quote: { status: QuoteStatus; source: string }) =>
  quote.status === 'new' && quote.source === 'calculator'

export const QUOTE_EVENT_LABELS = {
  received: 'Request received',
  created: 'Created by you',
  edited: 'Edited',
  sent: 'Sent to the client',
  reminded: 'Reminder sent',
  accepted: 'Accepted by the client',
  declined: 'Declined by the client',
  expired: 'Expired',
  dismissed: 'Dismissed',
  reopened: 'Reopened',
  converted: 'Turned into an invoice',
  viewed: 'Viewed by the client',
} as const

const QUOTE_STATUS_FILTERS = ['all', ...quoteStatuses] as const
export type QuoteStatusFilter = (typeof QUOTE_STATUS_FILTERS)[number]

export const QUOTE_STATUS_LABELS = {
  new: 'New',
  sent: 'Sent',
  accepted: 'Accepted',
  declined: 'Declined',
  expired: 'Expired',
  converted: 'Converted',
  dismissed: 'Dismissed',
} as const

const MAX_QUOTE_SERVICES = 100

export const MAX_QUOTE_ITEMS = 50

export const MAX_PUBLIC_BODY_BYTES = 64 * 1024

const selectionSchema = z.strictObject({
  serviceId: z.string().min(1).max(64),
  quantity: z.number().int().min(1).max(1_000_000),
  optionIds: z.array(z.string().min(1).max(64)).max(50),
})

const messageSchema = z
  .string()
  .trim()
  .max(2000, 'Message must be 2000 characters or fewer')

export const quoteDetailsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter your name')
    .max(120, 'Name must be 120 characters or fewer'),
  email: z
    .string()
    .trim()
    .max(254, 'Email must be 254 characters or fewer')
    .pipe(z.email('Enter a valid email address')),
  message: messageSchema,
})

export const quoteFormSchema = quoteDetailsSchema.extend({
  phone: phoneSchema,
  website: z.string().max(200),
})

export const quoteRequestSchema = z.strictObject({
  ...quoteDetailsSchema.shape,
  // Hidden form field. People leave it empty and form-filling bots do not.
  website: z.string().max(200).optional(),
  message: messageSchema.default(''),
  phone: phoneSchema.default(''),
  turnstileToken: z
    .string()
    .min(1, 'Complete the spam check')
    .max(2048, 'The spam check token is invalid'),
  selections: z
    .array(selectionSchema)
    .min(1, 'Select at least one service')
    .max(MAX_QUOTE_SERVICES),
  // Currency the visitor viewed prices in. The server checks it against the
  // approved list and ignores it otherwise.
  displayCurrency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
})

export type QuoteRequest = z.infer<typeof quoteRequestSchema>

export const quoteStatusUpdateSchema = z.object({
  id: z.string().min(1).max(64),
  status: z.enum(['new', 'dismissed']),
})

export const convertQuoteSchema = z.strictObject({
  id: z.string().min(1).max(64),
  today: dateSchema,
  advancePercent: z
    .number()
    .int()
    .min(MIN_ADVANCE_PERCENT)
    .max(MAX_ADVANCE_PERCENT)
    .nullish(),
})

/** Statuses a client may see through the public link. */
export const PUBLIC_QUOTE_STATUSES = [
  'sent',
  'accepted',
  'declined',
  'expired',
  'converted',
] as const satisfies readonly QuoteStatus[]

/** Statuses an admin may still send to the client or turn into an invoice. */
export const SENDABLE_QUOTE_STATUSES = [
  'new',
  'sent',
  'expired',
] as const satisfies readonly QuoteStatus[]

export const INVOICEABLE_QUOTE_STATUSES = [
  'new',
  'sent',
  'accepted',
  'expired',
] as const satisfies readonly QuoteStatus[]

/** Statuses where the client accepted. The extras still optional are the ones they didn't choose. */
export const ACCEPTED_QUOTE_STATUSES = [
  'accepted',
  'converted',
] as const satisfies readonly QuoteStatus[]

const quoteResponseShape = {
  token: z.string().min(1).max(64),
  // The version of the quote the client was shown, from `getPublicQuote`.
  version: z.string().regex(/^[0-9a-f]{64}$/),
}

/** Only an acceptance carries the optional extras the client ticked. */
export const quoteResponseSchema = z.discriminatedUnion('response', [
  z.strictObject({
    ...quoteResponseShape,
    response: z.literal('accepted'),
    optionalIds: z
      .array(z.string().min(1).max(64))
      .max(MAX_QUOTE_ITEMS)
      .default([]),
  }),
  z.strictObject({
    ...quoteResponseShape,
    response: z.literal('declined'),
  }),
])

export const sendQuoteSchema = z.strictObject({
  id: z.string().min(1).max(64),
})

export const bulkDismissSchema = z.strictObject({
  ids: z.array(z.string().min(1).max(64)).min(1).max(100),
})

export const quoteFilterSchema = z.object({
  status: z.enum(QUOTE_STATUS_FILTERS).catch('all'),
})

export type QuoteInvoiceItem = {
  description: string
  quantity: number
  unitPrice: number
  taxable: boolean
}

/**
 * One invoice line per priced service, plus one single-quantity line per
 * chosen option, so the invoice subtotal equals the quote subtotal. Recurring
 * lines are left out because the quote total excludes them too. Options
 * share the taxable flag of their service.
 */
export function quoteInvoiceItems(
  breakdown: PricingBreakdown,
): QuoteInvoiceItem[] {
  return pricedLineItems(breakdown.lines)
}

/** `quoteInvoiceItems` with each line's details. Option lines have none. */
export function convertedInvoiceItems(
  breakdown: PricingBreakdown,
): (QuoteInvoiceItem & { details: string })[] {
  return breakdown.lines.flatMap((line) => {
    const [item, ...options] = pricedLineItems([line])
    return [
      { ...item, details: line.details ?? '' },
      ...options.map((option) => ({ ...option, details: '' })),
    ]
  })
}

export function quoteRecurringItems(
  breakdown: PricingBreakdown,
  billing: RecurringInterval,
): QuoteInvoiceItem[] {
  return pricedLineItems(
    breakdown.recurring.lines.filter((line) => line.billing === billing),
  )
}

export function quoteRecurringIntervals(
  breakdown: PricingBreakdown,
): RecurringInterval[] {
  return [
    ...new Set(
      breakdown.recurring.lines.flatMap((line) =>
        line.billing === 'one_time' ? [] : [line.billing],
      ),
    ),
  ]
}

function pricedLineItems(lines: PricedLine[]): QuoteInvoiceItem[] {
  return lines.flatMap((line) => [
    {
      description: line.name,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxable: line.taxable,
    },
    ...line.options.map((option) => ({
      description: `${line.name}: ${option.name}`,
      quantity: 1,
      unitPrice: option.amount,
      taxable: line.taxable,
    })),
  ])
}

/**
 * The optional parts of the quote layout, each shown or hidden per quote.
 * The parts every quote needs have no toggle.
 */
export const DEFAULT_QUOTE_SECTIONS = {
  logo: true,
  businessEmail: true,
  businessPhone: true,
  businessAddress: false,
  clientCompany: true,
  clientEmail: false,
  project: true,
  date: true,
  validUntil: true,
  intro: true,
  itemDetails: true,
  tax: true,
  optionalExtras: true,
  terms: true,
  signature: true,
}

export type QuoteSectionKey = keyof typeof DEFAULT_QUOTE_SECTIONS
export type QuoteSections = Record<QuoteSectionKey, boolean>

const QUOTE_SECTION_KEYS = Object.keys(
  DEFAULT_QUOTE_SECTIONS,
) as QuoteSectionKey[]

/**
 * The toggles a quote shows with. A key missing from `stored`, or not a
 * boolean, takes its default, so quotes saved before a toggle existed still
 * render. Quotes made before any toggles have `stored` null.
 */
export function quoteSections(
  stored: Partial<Record<string, unknown>> | null | undefined,
): QuoteSections {
  const sections = { ...DEFAULT_QUOTE_SECTIONS }
  for (const key of QUOTE_SECTION_KEYS) {
    const value = stored?.[key]
    if (typeof value === 'boolean') sections[key] = value
  }
  return sections
}

const sectionFlag = z.boolean().optional()

/** Takes any subset of the toggles and fills the rest with the defaults. */
export const quoteSectionsSchema = z
  .strictObject({
    logo: sectionFlag,
    businessEmail: sectionFlag,
    businessPhone: sectionFlag,
    businessAddress: sectionFlag,
    clientCompany: sectionFlag,
    clientEmail: sectionFlag,
    project: sectionFlag,
    date: sectionFlag,
    validUntil: sectionFlag,
    intro: sectionFlag,
    itemDetails: sectionFlag,
    tax: sectionFlag,
    optionalExtras: sectionFlag,
    terms: sectionFlag,
    signature: sectionFlag,
  } satisfies Record<QuoteSectionKey, typeof sectionFlag>)
  .transform(quoteSections)

/** Statuses where the admin may still change prices and items. */
export const EDITABLE_QUOTE_STATUSES = [
  'new',
  'sent',
  'expired',
] as const satisfies readonly QuoteStatus[]

const editMoney = (max: number, label: string) =>
  z
    .string()
    .trim()
    .regex(
      new RegExp(`^\\d{1,${max}}(\\.\\d{1,2})?$`),
      `${label} must be a number with up to two decimals`,
    )
    .transform(decimalToMinor)

const editQuantity = z
  .string()
  .trim()
  .regex(/^\d{1,4}$/, 'Quantity must be a whole number')
  .transform(Number)
  .refine((n) => n >= 1, 'Quantity must be 1 or higher')

const editText = (max: number, label: string) =>
  z.string().trim().max(max, `${label} must be ${max} characters or fewer`)

const adminNoteSchema = editText(2000, 'Note')

/** The text fields the client reads on the quote, apart from the name and email. */
const quoteTextShape = {
  company: editText(120, 'Company'),
  projectTitle: editText(200, 'Project title'),
  projectSubtitle: editText(200, 'Project subtitle'),
  intro: editText(5000, 'Intro'),
  terms: editText(5000, 'Terms'),
}

export type QuoteTextKey = keyof typeof quoteTextShape
export const QUOTE_TEXT_KEYS = Object.keys(quoteTextShape) as QuoteTextKey[]

const optionalQuoteText = {
  company: quoteTextShape.company.optional(),
  projectTitle: quoteTextShape.projectTitle.optional(),
  projectSubtitle: quoteTextShape.projectSubtitle.optional(),
  intro: quoteTextShape.intro.optional(),
  terms: quoteTextShape.terms.optional(),
}

export type QuoteText = Partial<Record<QuoteTextKey, string>>

export const quoteItemSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(500, 'Name must be 500 characters or fewer'),
  details: editText(2000, 'Details').default(''),
  quantity: editQuantity,
  unitPrice: editMoney(8, 'Unit price'),
  taxable: z.boolean(),
  billing: z.enum(serviceBillings).default('one_time'),
  // Priced on the quote but left out of every total and of the invoice.
  optional: z.boolean().default(false),
})

export type QuoteItem = z.output<typeof quoteItemSchema>

export const quoteDocumentSchema = z.strictObject({
  ...quoteDetailsSchema.pick({ name: true, email: true }).shape,
  company: quoteTextShape.company.default(''),
  projectTitle: quoteTextShape.projectTitle.default(''),
  projectSubtitle: quoteTextShape.projectSubtitle.default(''),
  intro: quoteTextShape.intro.default(''),
  terms: quoteTextShape.terms.default(''),
  sections: quoteSectionsSchema.default(() => quoteSections(null)),
  items: z
    .array(quoteItemSchema)
    .min(1, 'Keep at least one item')
    .max(MAX_QUOTE_ITEMS, `Use ${MAX_QUOTE_ITEMS} items or fewer`),
  discount: editMoney(9, 'Discount'),
  adminNote: adminNoteSchema,
  // The owner's own date. Empty counts from the day the quote is sent.
  validUntil: z.union([z.literal(''), dateSchema]).default(''),
})

export type QuoteDocumentInput = z.output<typeof quoteDocumentSchema>

export const quoteCreateSchema = quoteDocumentSchema

export type QuoteCreateInput = QuoteDocumentInput

/** Creating it marks the lead as won. */
export const quoteCreateForLeadSchema = quoteDocumentSchema.extend({
  leadId: z.string().min(1).max(64).optional(),
})

export type QuoteCreateForLeadInput = z.infer<typeof quoteCreateForLeadSchema>

/** Replaces every item and text field. */
export const quoteEditSchema = quoteDocumentSchema.extend({
  id: z.string().min(1).max(64),
})

export type QuoteEditInput = z.infer<typeof quoteEditSchema>

type StoredQuoteDocument = {
  contactName: string
  contactEmail: string
  contactCompany: string
  projectTitle: string
  projectSubtitle: string
  intro: string
  terms: string
  sections: Partial<Record<string, unknown>> | null
  breakdown: PricingBreakdown
  adminNote: string
  validUntil: string | null
  validUntilFixed: boolean
}

export const toQuoteDocumentValues = (quote: StoredQuoteDocument) => ({
  name: quote.contactName,
  email: quote.contactEmail,
  company: quote.contactCompany,
  projectTitle: quote.projectTitle,
  projectSubtitle: quote.projectSubtitle,
  intro: quote.intro,
  terms: quote.terms,
  sections: quoteSections(quote.sections),
  items: quoteItemValues(quote.breakdown),
  discount: minorToDecimal(quote.breakdown.discountAmount),
  adminNote: quote.adminNote,
  validUntil: quote.validUntilFixed ? (quote.validUntil ?? '') : '',
})

export const toQuoteEditValues = (
  quote: StoredQuoteDocument & { id: string },
) => ({
  id: quote.id,
  ...toQuoteDocumentValues(quote),
})

export type QuoteItemValues = z.input<typeof quoteItemSchema> &
  Pick<QuoteItem, 'details' | 'billing' | 'optional'>

/**
 * A breakdown's lines as editor items: required one-time lines, then
 * recurring lines, then optional lines. Each chosen option becomes an item
 * of its own, as on the invoice, so the totals stay the same.
 */
export function quoteItemValues(
  breakdown: PricingBreakdown,
): QuoteItemValues[] {
  const items = (lines: PricedLine[], optional: boolean) =>
    lines.flatMap((line): QuoteItemValues[] => [
      {
        name: line.name,
        details: line.details ?? '',
        quantity: String(line.quantity),
        unitPrice: minorToDecimal(line.unitPrice),
        taxable: line.taxable,
        billing: line.billing,
        optional,
      },
      ...line.options.map((option) => ({
        name: `${line.name}: ${option.name}`,
        details: '',
        quantity: '1',
        unitPrice: minorToDecimal(option.amount),
        taxable: line.taxable,
        billing: line.billing,
        optional,
      })),
    ])
  return [
    ...items(breakdown.lines, false),
    ...items(breakdown.recurring.lines, false),
    ...items(breakdown.optional ?? [], true),
  ]
}

/**
 * Prices quote items. Required one-time items become `lines`, required
 * recurring items become `recurring.lines`, and optional items of any billing
 * become `optional`, which no total includes.
 */
export function buildQuoteBreakdown(
  items: Pick<
    QuoteItem,
    | 'name'
    | 'details'
    | 'quantity'
    | 'unitPrice'
    | 'taxable'
    | 'billing'
    | 'optional'
  >[],
  discount: number,
  taxRateBps: number,
  makeId: () => string = createId,
): PricingBreakdown {
  const line = (item: (typeof items)[number]): PricedLine => ({
    serviceId: `item-${makeId()}`,
    name: item.name,
    billing: item.billing,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    baseAmount: item.unitPrice * item.quantity,
    options: [],
    amount: item.unitPrice * item.quantity,
    taxable: item.taxable,
    ...(item.details && { details: item.details }),
  })
  const required = items.filter((item) => !item.optional)
  return totalsFor(
    required.filter((item) => item.billing === 'one_time').map(line),
    required.filter((item) => item.billing !== 'one_time').map(line),
    taxRateBps,
    discount,
    items.filter((item) => item.optional).map(line),
  )
}

/**
 * The breakdown once the client accepts with the optional lines `ids`. Those
 * lines move into the one-time or recurring lines, marked `extra`, and the
 * totals are worked out again at `taxRateBps` with the same discount. The
 * other optional lines stay optional. With no IDs the breakdown comes back
 * as it is. Null when an ID is repeated or is not an optional line.
 */
export function applyChosenExtras(
  breakdown: PricingBreakdown,
  ids: readonly string[],
  taxRateBps: number,
): PricingBreakdown | null {
  if (ids.length === 0) return breakdown
  const offered = breakdown.optional ?? []
  const wanted = new Set(ids)
  if (
    wanted.size !== ids.length ||
    ids.some((id) => !offered.some((line) => line.serviceId === id))
  ) {
    return null
  }
  const chosen = offered
    .filter((line) => wanted.has(line.serviceId))
    .map((line) => ({ ...line, extra: true }))
  return totalsFor(
    [...breakdown.lines, ...chosen.filter((l) => l.billing === 'one_time')],
    [
      ...breakdown.recurring.lines,
      ...chosen.filter((l) => l.billing !== 'one_time'),
    ],
    taxRateBps,
    breakdown.discountAmount,
    offered.filter((line) => !wanted.has(line.serviceId)),
  )
}

/**
 * Moves the extras a client chose back to the optional lines, so a copy of
 * an accepted quote offers all of them again.
 */
export function withoutChosenExtras(
  breakdown: PricingBreakdown,
  taxRateBps: number,
): PricingBreakdown {
  const chosen = [...breakdown.lines, ...breakdown.recurring.lines].filter(
    (line) => line.extra,
  )
  if (chosen.length === 0) return breakdown
  return totalsFor(
    breakdown.lines.filter((line) => !line.extra),
    breakdown.recurring.lines.filter((line) => !line.extra),
    taxRateBps,
    breakdown.discountAmount,
    [
      ...(breakdown.optional ?? []),
      ...chosen.map((line) => {
        const copy = { ...line }
        delete copy.extra
        return copy
      }),
    ],
  )
}

/**
 * The MCP `update_quote` edit. Its items replace the required one-time lines
 * only, so they have no details, billing or optional flag.
 */
export const quoteLinesEditSchema = z.strictObject({
  id: z.string().min(1).max(64),
  items: z
    .array(
      z.strictObject({
        description: z
          .string()
          .trim()
          .min(1, 'Description is required')
          .max(500, 'Description must be 500 characters or fewer'),
        quantity: editQuantity,
        unitPrice: editMoney(8, 'Unit price'),
        taxable: z.boolean(),
      }),
    )
    .min(1, 'Keep at least one item')
    .max(MAX_QUOTE_ITEMS, `Use ${MAX_QUOTE_ITEMS} items or fewer`),
  discount: editMoney(9, 'Discount'),
  adminNote: adminNoteSchema,
  // A text field left out stays as it is on the quote.
  ...optionalQuoteText,
})

export type QuoteLinesEditInput = z.infer<typeof quoteLinesEditSchema>

/** An MCP edit of the note and text fields alone. The lines stay as they are. */
export const quoteTextEditSchema = z.object({
  adminNote: adminNoteSchema,
  ...optionalQuoteText,
})

export const toQuoteText = (quote: {
  contactCompany: string
  projectTitle: string
  projectSubtitle: string
  intro: string
  terms: string
}): Required<QuoteText> => ({
  company: quote.contactCompany,
  projectTitle: quote.projectTitle,
  projectSubtitle: quote.projectSubtitle,
  intro: quote.intro,
  terms: quote.terms,
})

export const toQuoteLinesEditValues = (quote: {
  id: string
  breakdown: PricingBreakdown
  adminNote: string
  contactCompany: string
  projectTitle: string
  projectSubtitle: string
  intro: string
  terms: string
}) => ({
  id: quote.id,
  ...toQuoteText(quote),
  items: quoteInvoiceItems(quote.breakdown).map((item) => ({
    description: item.description,
    quantity: String(item.quantity),
    unitPrice: minorToDecimal(item.unitPrice),
    taxable: item.taxable,
  })),
  discount: minorToDecimal(quote.breakdown.discountAmount),
  adminNote: quote.adminNote,
})

export type QuoteLineContent = Pick<QuoteLinesEditInput, 'discount'> & {
  items: Pick<
    QuoteInvoiceItem,
    'description' | 'quantity' | 'unitPrice' | 'taxable'
  >[]
} & QuoteText

/** Whether two edits show the client the same one-time items and discount. */
export const sameQuoteLines = (a: QuoteLineContent, b: QuoteLineContent) =>
  a.discount === b.discount &&
  a.items.length === b.items.length &&
  a.items.every((item, index) => {
    const other = b.items[index]
    return (
      item.description === other.description &&
      item.quantity === other.quantity &&
      item.unitPrice === other.unitPrice &&
      item.taxable === other.taxable
    )
  })

/**
 * Whether two edits show the client the same quote: the same one-time items,
 * discount and text. A text field missing from `a` counts as unchanged.
 */
export const sameQuoteContent = (a: QuoteLineContent, b: QuoteLineContent) =>
  sameQuoteLines(a, b) &&
  QUOTE_TEXT_KEYS.every((key) => a[key] === undefined || a[key] === b[key])

const CSV_HEADER = [
  'Number',
  'Received',
  'Name',
  'Email',
  'Status',
  'Currency',
  'Total',
  'Valid until',
  'Message',
  'Display currency',
  'Display rate',
]

// A cell that starts with one of these runs as a formula in spreadsheets.
const csvCell = (value: string) => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function quotesToCsv(
  rows: {
    number: string | null
    createdAt: string
    contactName: string
    contactEmail: string
    status: QuoteStatus
    currency: string
    total: number
    validUntil: string | null
    message: string
    displayCurrency: string | null
    displayRate: number | null
  }[],
): string {
  const lines = rows.map((row) =>
    [
      row.number ?? '',
      row.createdAt,
      row.contactName,
      row.contactEmail,
      QUOTE_STATUS_LABELS[row.status],
      row.currency,
      minorToDecimal(row.total),
      row.validUntil ?? '',
      row.message,
      row.displayCurrency ?? '',
      row.displayCurrency && row.displayRate ? String(row.displayRate) : '',
    ]
      .map(csvCell)
      .join(','),
  )
  return [CSV_HEADER.join(','), ...lines].join('\r\n')
}
