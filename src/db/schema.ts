import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import { createId } from '#/lib/id'
import type { ApiPermissions } from '#/lib/api-keys'
import type { PricingBreakdown } from '#/lib/pricing'
import type { QuoteSections } from '#/lib/quotes'

// Money is stored in minor units (cents). Tax rates and percentage price
// modifiers are stored in basis points (1500 = 15%). Dates are `YYYY-MM-DD`
// text and timestamps are UTC ISO 8601 text.

export const invoiceStatuses = [
  'draft',
  'sent',
  'paid',
  'overdue',
  'void',
] as const
export const quoteStatuses = [
  'new',
  'sent',
  'accepted',
  'declined',
  'expired',
  'converted',
  'dismissed',
] as const
export const quoteSources = ['calculator', 'admin'] as const
// `access` is an Access login, which arrives with OAuth.
export const mcpCallerKinds = ['key', 'access'] as const
export const mcpApprovalStatuses = [
  'pending',
  'executing',
  'done',
  'failed',
  'rejected',
  'expired',
] as const
export const modifierTypes = ['flat', 'percent'] as const
export const recurringIntervals = [
  'weekly',
  'monthly',
  'quarterly',
  'yearly',
] as const
export const pricingModes = ['fixed', 'custom'] as const
export const serviceBillings = [
  'one_time',
  'weekly',
  'monthly',
  'quarterly',
  'yearly',
] as const
export const optionSelections = ['single', 'multiple'] as const
export const emailStatuses = [
  'pending',
  'sent',
  'failed',
  'delivered',
  'bounced',
  'complained',
] as const

export const quoteEventTypes = [
  'received',
  'created',
  'edited',
  'sent',
  'reminded',
  'accepted',
  'declined',
  'expired',
  'dismissed',
  'reopened',
  'converted',
  'viewed',
] as const

export const invoiceEventTypes = [
  'created',
  'edited',
  'sent',
  'emailed',
  'reminded',
  'viewed',
  'overdue',
  'paid',
  'unpaid',
  'voided',
  'advance_paid',
  'advance_unpaid',
] as const

export const paymentMethods = [
  'bank_transfer',
  'cash',
  'card',
  'cheque',
  'online',
  'other',
] as const

export const leadPlatforms = [
  'instagram',
  'facebook',
  'tiktok',
  'linkedin',
  'x',
  'whatsapp',
  'other',
] as const
export const leadStatuses = [
  'saved',
  'messaged',
  'seen',
  'replied',
  'won',
  'closed',
] as const
export const leadCloseReasons = [
  'no_reply',
  'not_interested',
  'bad_fit',
  'other',
] as const
export const leadEventTypes = [
  'saved',
  'messaged',
  'checked_unseen',
  'checked_seen',
  'followed_up',
  'replied',
  'rescheduled',
  'won',
  'closed',
  'reopened',
  'note',
] as const

export type LeadPlatform = (typeof leadPlatforms)[number]
export type LeadStatus = (typeof leadStatuses)[number]
export type LeadCloseReason = (typeof leadCloseReasons)[number]
export type LeadEventType = (typeof leadEventTypes)[number]

export type QuoteEventType = (typeof quoteEventTypes)[number]
export type InvoiceEventType = (typeof invoiceEventTypes)[number]
export type PaymentMethod = (typeof paymentMethods)[number]
export type InvoiceStatus = (typeof invoiceStatuses)[number]
export type QuoteStatus = (typeof quoteStatuses)[number]
export type QuoteSource = (typeof quoteSources)[number]
export type McpCallerKind = (typeof mcpCallerKinds)[number]
export type McpApprovalStatus = (typeof mcpApprovalStatuses)[number]

export type McpApprovalSummary = {
  title: string
  client: string | null
  amount: string | null
  changes: { field: string; from: string; to: string }[]
}
export type ModifierType = (typeof modifierTypes)[number]
export type RecurringInterval = (typeof recurringIntervals)[number]
export type PricingMode = (typeof pricingModes)[number]
export type ServiceBilling = (typeof serviceBillings)[number]
export type OptionSelection = (typeof optionSelections)[number]
export type EmailStatus = (typeof emailStatuses)[number]

export type QuoteSelection = {
  serviceId: string
  quantity: number
  optionIds: string[]
}[]

export type RecurringItem = {
  description: string
  quantity: number
  unitPrice: number
  taxable?: boolean
}

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => createId())

const createdAt = () =>
  text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)

const inList = (column: string, values: readonly string[]) =>
  sql.raw(`${column} in (${values.map((v) => `'${v}'`).join(', ')})`)

export const settings = sqliteTable(
  'settings',
  {
    id: text('id').primaryKey().default('main'),
    businessName: text('business_name').notNull(),
    address: text('address').notNull().default(''),
    email: text('email').notNull().default(''),
    replyToEmail: text('reply_to_email').notNull().default(''),
    currency: text('currency').notNull().default('USD'),
    approvedCurrencies: text('approved_currencies', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    taxRateBps: integer('tax_rate_bps').notNull().default(0),
    invoicePrefix: text('invoice_prefix').notNull().default('INV'),
    nextInvoiceNumber: integer('next_invoice_number').notNull().default(1),
    nextQuoteNumber: integer('next_quote_number').notNull().default(1),
    paymentInstructions: text('payment_instructions').notNull().default(''),
    bankName: text('bank_name').notNull().default(''),
    bankBranch: text('bank_branch').notNull().default(''),
    bankAccountName: text('bank_account_name').notNull().default(''),
    bankAccountNumber: text('bank_account_number').notNull().default(''),
    bankSwiftCode: text('bank_swift_code').notNull().default(''),
    logoKey: text('logo_key'),
    invoiceEmailSubject: text('invoice_email_subject').notNull().default(''),
    invoiceEmailBody: text('invoice_email_body').notNull().default(''),
    invoiceEmailButton: text('invoice_email_button').notNull().default(''),
    sendReminders: integer('send_reminders', { mode: 'boolean' })
      .notNull()
      .default(false),
    paymentTermDays: integer('payment_term_days').notNull().default(14),
    quoteValidityDays: integer('quote_validity_days').notNull().default(30),
    calculatorTitle: text('calculator_title').notNull().default(''),
    calculatorDescription: text('calculator_description').notNull().default(''),
    leadOpenerTemplate: text('lead_opener_template').notNull().default(''),
    leadFollowUpTemplate: text('lead_follow_up_template').notNull().default(''),
    leadMaxFollowUps: integer('lead_max_follow_ups').notNull().default(2),
    sendLeadDigest: integer('send_lead_digest', { mode: 'boolean' })
      .notNull()
      .default(true),
    phone: text('phone').notNull().default(''),
    signerName: text('signer_name').notNull().default(''),
    // Terms a new quote starts with, one per line.
    quoteTerms: text('quote_terms').notNull().default(''),
    // IANA zone the admin, emails and lead summary show times in.
    timeZone: text('time_zone').notNull().default('Asia/Colombo'),
    // Added to by every catalogue or settings write. Keys the public catalogue cache.
    catalogueVersion: integer('catalogue_version').notNull().default(0),
  },
  (t) => [
    check('settings_single_row', sql`${t.id} = 'main'`),
    check('settings_tax_rate_range', sql`${t.taxRateBps} between 0 and 10000`),
    check('settings_next_number_positive', sql`${t.nextInvoiceNumber} >= 1`),
  ],
)

export const serviceCategories = sqliteTable('service_categories', {
  id: id(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
})

// `unitPrice` is the price for `fixed` services and only a default for
// `custom` ones. The new columns carry no table-level checks because SQLite
// would have to rebuild the table to add them, so Zod enforces their ranges.
export const services = sqliteTable(
  'services',
  {
    id: id(),
    categoryId: text('category_id').references(() => serviceCategories.id),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    note: text('note').notNull().default(''),
    unitLabel: text('unit_label').notNull().default('unit'),
    unitPrice: integer('unit_price').notNull(),
    pricingMode: text('pricing_mode', { enum: pricingModes })
      .notNull()
      .default('fixed'),
    billing: text('billing', { enum: serviceBillings })
      .notNull()
      .default('one_time'),
    minQuantity: integer('min_quantity').notNull().default(1),
    maxQuantity: integer('max_quantity'),
    quantityStep: integer('quantity_step').notNull().default(1),
    taxable: integer('taxable', { mode: 'boolean' }).notNull().default(true),
    estimatedDaysMin: real('estimated_days_min'),
    estimatedDaysMax: real('estimated_days_max'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    isPrivate: integer('is_private', { mode: 'boolean' })
      .notNull()
      .default(false),
    alwaysIncluded: integer('always_included', { mode: 'boolean' })
      .notNull()
      .default(false),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    check('services_unit_price_nonneg', sql`${t.unitPrice} >= 0`),
    index('services_active_sort_idx').on(t.active, t.sortOrder),
    index('services_category_idx').on(t.categoryId),
  ],
)

export const serviceOptionGroups = sqliteTable(
  'service_option_groups',
  {
    id: id(),
    serviceId: text('service_id')
      .notNull()
      .references(() => services.id),
    name: text('name').notNull(),
    selection: text('selection', { enum: optionSelections })
      .notNull()
      .default('multiple'),
    required: integer('required', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('service_option_groups_service_idx').on(t.serviceId)],
)

export const serviceOptions = sqliteTable(
  'service_options',
  {
    id: id(),
    serviceId: text('service_id')
      .notNull()
      .references(() => services.id),
    groupId: text('group_id').references(() => serviceOptionGroups.id),
    name: text('name').notNull(),
    modifierType: text('modifier_type', { enum: modifierTypes }).notNull(),
    modifierValue: integer('modifier_value').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    check('service_options_type', inList('modifier_type', modifierTypes)),
    index('service_options_service_idx').on(t.serviceId),
  ],
)

export const serviceDependencies = sqliteTable(
  'service_dependencies',
  {
    id: id(),
    serviceId: text('service_id')
      .notNull()
      .references(() => services.id),
    requiredServiceId: text('required_service_id')
      .notNull()
      .references(() => services.id),
  },
  (t) => [
    check(
      'service_dependencies_not_self',
      sql`${t.serviceId} <> ${t.requiredServiceId}`,
    ),
    uniqueIndex('service_dependencies_pair_idx').on(
      t.serviceId,
      t.requiredServiceId,
    ),
  ],
)

export const packageCategories = sqliteTable('package_categories', {
  id: id(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
})

export const packages = sqliteTable(
  'packages',
  {
    id: id(),
    categoryId: text('category_id').references(() => packageCategories.id),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    isPrivate: integer('is_private', { mode: 'boolean' })
      .notNull()
      .default(false),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    index('packages_active_sort_idx').on(t.active, t.sortOrder),
    index('packages_category_idx').on(t.categoryId),
  ],
)

// `optionIds` lists the service options the package preselects.
export const packageItems = sqliteTable(
  'package_items',
  {
    id: id(),
    packageId: text('package_id')
      .notNull()
      .references(() => packages.id),
    serviceId: text('service_id')
      .notNull()
      .references(() => services.id),
    quantity: integer('quantity').notNull().default(1),
    optionIds: text('option_ids', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    check('package_items_quantity_positive', sql`${t.quantity} >= 1`),
    uniqueIndex('package_items_pair_idx').on(t.packageId, t.serviceId),
  ],
)

export const clients = sqliteTable(
  'clients',
  {
    id: id(),
    name: text('name').notNull(),
    company: text('company').notNull().default(''),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    address: text('address').notNull().default(''),
    notes: text('notes').notNull().default(''),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [index('clients_email_idx').on(t.email)],
)

// Latest rate from `base` to `quote`, refreshed by the daily job.
export const exchangeRates = sqliteTable(
  'exchange_rates',
  {
    base: text('base').notNull(),
    quote: text('quote').notNull(),
    rate: real('rate').notNull(),
    fetchedAt: text('fetched_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.base, t.quote] })],
)

export const quotes = sqliteTable(
  'quotes',
  {
    id: id(),
    number: text('number').unique(),
    publicToken: text('public_token').unique(),
    validUntil: text('valid_until'),
    // The owner chose `validUntil`, so sending keeps it.
    validUntilFixed: integer('valid_until_fixed', { mode: 'boolean' })
      .notNull()
      .default(false),
    sentAt: text('sent_at'),
    respondedAt: text('responded_at'),
    contactName: text('contact_name').notNull(),
    contactEmail: text('contact_email').notNull(),
    contactCompany: text('contact_company').notNull().default(''),
    contactPhone: text('contact_phone').notNull().default(''),
    message: text('message').notNull().default(''),
    projectTitle: text('project_title').notNull().default(''),
    projectSubtitle: text('project_subtitle').notNull().default(''),
    intro: text('intro').notNull().default(''),
    // One term per line.
    terms: text('terms').notNull().default(''),
    // Which optional parts the quote shows. Null on quotes made before the
    // toggles existed: `quoteSections` gives them the defaults.
    sections: text('sections', { mode: 'json' }).$type<
      Partial<QuoteSections>
    >(),
    selection: text('selection', { mode: 'json' })
      .$type<QuoteSelection>()
      .notNull(),
    breakdown: text('breakdown', { mode: 'json' }).$type<PricingBreakdown>(),
    // Rate the breakdown was priced at. Null on quotes made before it was kept.
    taxRateBps: integer('tax_rate_bps'),
    adminNote: text('admin_note').notNull().default(''),
    currency: text('currency').notNull().default('LKR'),
    // Currency the visitor viewed prices in and the rate from `currency` to it
    // when the quote was submitted. Both are null when they saw the base currency.
    displayCurrency: text('display_currency'),
    displayRate: real('display_rate'),
    total: integer('total').notNull(),
    status: text('status', { enum: quoteStatuses }).notNull().default('new'),
    source: text('source', { enum: quoteSources })
      .notNull()
      .default('calculator'),
    createdAt: createdAt(),
    // Set from the client's browser when they open the public link.
    viewedAt: text('viewed_at'),
    lastViewedAt: text('last_viewed_at'),
    viewCount: integer('view_count').notNull().default(0),
  },
  (t) => [
    check('quotes_status', inList('status', quoteStatuses)),
    check('quotes_source', inList('source', quoteSources)),
    index('quotes_status_idx').on(t.status),
  ],
)

export const quoteEvents = sqliteTable(
  'quote_events',
  {
    id: id(),
    quoteId: text('quote_id')
      .notNull()
      .references(() => quotes.id, { onDelete: 'cascade' }),
    type: text('type', { enum: quoteEventTypes }).notNull(),
    detail: text('detail').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [
    check('quote_events_type', inList('type', quoteEventTypes)),
    index('quote_events_quote_idx').on(t.quoteId, t.createdAt),
  ],
)

export const invoices = sqliteTable(
  'invoices',
  {
    id: id(),
    number: text('number').notNull().unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id),
    status: text('status', { enum: invoiceStatuses })
      .notNull()
      .default('draft'),
    issueDate: text('issue_date').notNull(),
    dueDate: text('due_date').notNull(),
    currency: text('currency').notNull(),
    // Currency the client sees amounts in and the rate from `currency` to it.
    // Both are null when the invoice is shown in `currency`.
    displayCurrency: text('display_currency'),
    displayRate: real('display_rate'),
    taxRateBps: integer('tax_rate_bps').notNull().default(0),
    discount: integer('discount').notNull().default(0),
    publicToken: text('public_token').unique(),
    sourceQuoteId: text('source_quote_id')
      .unique()
      .references(() => quotes.id),
    // Share of the total billed up front, in basis points. Null means no advance.
    advanceBps: integer('advance_bps'),
    advancePaidAt: text('advance_paid_at'),
    // Plain text, may span several lines. Shown on the public invoice.
    notes: text('notes').notNull().default(''),
    // Hosted checkout URL (PayHere, Stripe, Payoneer). Empty means no link.
    paymentLink: text('payment_link').notNull().default(''),
    sentAt: text('sent_at'),
    lastReminderAt: text('last_reminder_at'),
    createdAt: createdAt(),
    // `YYYY-MM-DD` the money arrived. Null until paid, and on invoices marked
    // paid before it was recorded.
    paidOn: text('paid_on'),
    paymentMethod: text('payment_method', { enum: paymentMethods }),
    paymentReference: text('payment_reference').notNull().default(''),
    // Set from the client's browser when they open the public link.
    viewedAt: text('viewed_at'),
    lastViewedAt: text('last_viewed_at'),
    viewCount: integer('view_count').notNull().default(0),
  },
  (t) => [
    check('invoices_status', inList('status', invoiceStatuses)),
    check(
      'invoices_payment_method',
      sql`${t.paymentMethod} is null or ${inList('payment_method', paymentMethods)}`,
    ),
    check('invoices_tax_rate_range', sql`${t.taxRateBps} between 0 and 10000`),
    check('invoices_discount_nonneg', sql`${t.discount} >= 0`),
    index('invoices_client_idx').on(t.clientId),
    index('invoices_status_due_idx').on(t.status, t.dueDate),
  ],
)

export const invoiceItems = sqliteTable(
  'invoice_items',
  {
    id: id(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull(),
    unitPrice: integer('unit_price').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    taxable: integer('taxable', { mode: 'boolean' }).notNull().default(true),
    // Plain text shown under the description, may span several lines.
    details: text('details').notNull().default(''),
  },
  (t) => [
    check('invoice_items_quantity_positive', sql`${t.quantity} >= 1`),
    index('invoice_items_invoice_idx').on(t.invoiceId, t.sortOrder),
  ],
)

export const invoiceEvents = sqliteTable(
  'invoice_events',
  {
    id: id(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    type: text('type', { enum: invoiceEventTypes }).notNull(),
    detail: text('detail').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [
    check('invoice_events_type', inList('type', invoiceEventTypes)),
    index('invoice_events_invoice_idx').on(t.invoiceId, t.createdAt),
  ],
)

export const recurringSchedules = sqliteTable(
  'recurring_schedules',
  {
    id: id(),
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id),
    items: text('items', { mode: 'json' }).$type<RecurringItem[]>().notNull(),
    interval: text('interval', { enum: recurringIntervals }).notNull(),
    nextRunDate: text('next_run_date').notNull(),
    autoSend: integer('auto_send', { mode: 'boolean' })
      .notNull()
      .default(false),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    // The schedule ends at whichever of these it reaches first. Both null
    // means it never ends. `runCount` counts invoices made since 0032.
    endDate: text('end_date'),
    maxRuns: integer('max_runs'),
    runCount: integer('run_count').notNull().default(0),
  },
  (t) => [
    check('recurring_interval', inList('interval', recurringIntervals)),
    index('recurring_active_next_idx').on(t.active, t.nextRunDate),
  ],
)

export const emailLog = sqliteTable(
  'email_log',
  {
    id: id(),
    invoiceId: text('invoice_id').references(() => invoices.id, {
      onDelete: 'set null',
    }),
    quoteId: text('quote_id').references(() => quotes.id, {
      onDelete: 'set null',
    }),
    type: text('type').notNull(),
    toAddress: text('to_address').notNull(),
    status: text('status', { enum: emailStatuses }).notNull(),
    providerId: text('provider_id'),
    error: text('error'),
    createdAt: createdAt(),
  },
  (t) => [
    check('email_log_status', inList('status', emailStatuses)),
    index('email_log_invoice_type_idx').on(t.invoiceId, t.type),
    index('email_log_quote_type_idx').on(t.quoteId, t.type),
    index('email_log_provider_idx').on(t.providerId),
  ],
)

export const leads = sqliteTable(
  'leads',
  {
    id: id(),
    platform: text('platform', { enum: leadPlatforms }).notNull(),
    handle: text('handle').notNull(),
    profileUrl: text('profile_url').notNull(),
    // Unique per profile, for example `instagram:studio_x`.
    profileKey: text('profile_key').notNull().unique(),
    name: text('name').notNull().default(''),
    note: text('note').notNull().default(''),
    status: text('status', { enum: leadStatuses }).notNull().default('saved'),
    // `YYYY-MM-DD`. Null once the lead is won or closed.
    nextActionOn: text('next_action_on'),
    followUps: integer('follow_ups').notNull().default(0),
    unseenChecks: integer('unseen_checks').notNull().default(0),
    lastContactedAt: text('last_contacted_at'),
    closeReason: text('close_reason', { enum: leadCloseReasons }),
    clientId: text('client_id').references(() => clients.id),
    quoteId: text('quote_id').references(() => quotes.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('leads_platform', inList('platform', leadPlatforms)),
    check('leads_status', inList('status', leadStatuses)),
    check(
      'leads_close_reason',
      sql`${t.closeReason} is null or ${inList('close_reason', leadCloseReasons)}`,
    ),
    index('leads_status_next_idx').on(t.status, t.nextActionOn),
  ],
)

export const leadEvents = sqliteTable(
  'lead_events',
  {
    id: id(),
    leadId: text('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    type: text('type', { enum: leadEventTypes }).notNull(),
    detail: text('detail').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [
    check('lead_events_type', inList('type', leadEventTypes)),
    index('lead_events_lead_idx').on(t.leadId, t.createdAt),
  ],
)

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: id(),
  // The push service URL for one browser on one device. Unique per device.
  endpoint: text('endpoint').notNull().unique(),
  // Base64url keys the browser gave us for encrypting the payload.
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  userAgent: text('user_agent').notNull().default(''),
  // `YYYY-MM-DD` in the lead time zone of the last digest push tried for this
  // device, whether or not it arrived.
  lastPushedOn: text('last_pushed_on'),
  createdAt: createdAt(),
})

// Keys for the MCP server. The key itself is never stored.
export const apiKeys = sqliteTable('api_keys', {
  id: id(),
  name: text('name').notNull(),
  // Hex SHA-256 of the whole key.
  keyHash: text('key_hash').notNull().unique(),
  // The first characters of the key, to tell keys apart in the admin.
  prefix: text('prefix').notNull(),
  permissions: text('permissions', { mode: 'json' })
    .$type<ApiPermissions>()
    .notNull(),
  createdAt: createdAt(),
  lastUsedAt: text('last_used_at'),
  revokedAt: text('revoked_at'),
})

// One row for each successful write made through MCP.
export const mcpWrites = sqliteTable(
  'mcp_writes',
  {
    id: id(),
    tool: text('tool').notNull(),
    callerKind: text('caller_kind', { enum: mcpCallerKinds }).notNull(),
    callerId: text('caller_id').notNull(),
    // The record that changed. Several IDs are joined with commas.
    targetId: text('target_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('mcp_writes_caller_kind', inList('caller_kind', mcpCallerKinds)),
    index('mcp_writes_created_idx').on(t.createdAt),
  ],
)

// A write that waits for the owner. `input` is what the tool was sent, and
// approving runs it through the same tool.
export const mcpApprovals = sqliteTable(
  'mcp_approvals',
  {
    id: id(),
    tool: text('tool').notNull(),
    input: text('input', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull(),
    callerKind: text('caller_kind', { enum: mcpCallerKinds }).notNull(),
    callerId: text('caller_id').notNull(),
    reason: text('reason').notNull(),
    summary: text('summary', { mode: 'json' })
      .$type<McpApprovalSummary>()
      .notNull(),
    // Hex SHA-256 of the records the request touches, when it was made.
    fingerprint: text('fingerprint').notNull(),
    status: text('status', { enum: mcpApprovalStatuses })
      .notNull()
      .default('pending'),
    // The tool's result once it ran, or why it failed.
    result: text('result', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    expiresAt: text('expires_at').notNull(),
    decidedAt: text('decided_at'),
  },
  (t) => [
    check('mcp_approvals_caller_kind', inList('caller_kind', mcpCallerKinds)),
    check('mcp_approvals_status', inList('status', mcpApprovalStatuses)),
    index('mcp_approvals_status_idx').on(t.status),
    index('mcp_approvals_caller_idx').on(t.callerId, t.createdAt),
  ],
)
