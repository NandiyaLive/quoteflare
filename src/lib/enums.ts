// Status and type lists shared by the schema, the server and client code.
// They live outside `src/db/schema.ts` so the browser bundle does not pull in drizzle-orm.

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
export type ModifierType = (typeof modifierTypes)[number]
export type RecurringInterval = (typeof recurringIntervals)[number]
export type PricingMode = (typeof pricingModes)[number]
export type ServiceBilling = (typeof serviceBillings)[number]
export type OptionSelection = (typeof optionSelections)[number]
export type EmailStatus = (typeof emailStatuses)[number]
