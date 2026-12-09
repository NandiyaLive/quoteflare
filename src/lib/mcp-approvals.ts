import type { InvoiceStatus, McpApprovalStatus, QuoteStatus } from '#/db/schema'
import {
  PUBLIC_QUOTE_STATUSES,
  sameQuoteContent,
  type QuoteInvoiceItem,
  type QuoteLinesEditInput,
} from './quotes'

type InvoiceText = { notes: string; paymentLink: string }
type QuoteContent = Pick<QuoteLinesEditInput, 'discount'> & {
  items: QuoteInvoiceItem[]
}

/** What each rule compares. `input` is what would be saved, after merging. */
type Cases = {
  change_invoice_status: { input: { status: InvoiceStatus }; current: null }
  set_advance_paid: { input: { paid: boolean }; current: null }
  create_invoice_draft: { input: InvoiceText; current: null }
  update_invoice_draft: { input: InvoiceText; current: InvoiceText }
  create_recurring_schedule: { input: { autoSend: boolean }; current: null }
  update_recurring_schedule: { input: { autoSend: boolean }; current: null }
  resume_recurring_schedule: { input: null; current: { autoSend: boolean } }
  restore_client: { input: null; current: { hasActiveAutoSend: boolean } }
  update_client: { input: { email: string }; current: { email: string } }
  update_quote: {
    input: QuoteContent
    current: QuoteContent & { status: QuoteStatus }
  }
}

export type ApprovalTool = keyof Cases

type Rules = {
  [Tool in ApprovalTool]: (
    input: Cases[Tool]['input'],
    current: Cases[Tool]['current'],
  ) => string | null
}

const REMINDERS = 'reminders may follow'
const AUTO_SEND = 'the daily job will email invoices'

const invoiceText = (input: InvoiceText, current: InvoiceText) => {
  if (input.paymentLink !== current.paymentLink) {
    return 'a payment link changes where money goes'
  }
  if (input.notes !== current.notes) {
    return 'the client reads invoice notes, and they could name another account'
  }
  return null
}

const NO_TEXT: InvoiceText = { notes: '', paymentLink: '' }

const autoSend = (input: { autoSend: boolean }) =>
  input.autoSend ? AUTO_SEND : null

const visibleToClient = (status: QuoteStatus) =>
  (PUBLIC_QUOTE_STATUSES as readonly QuoteStatus[]).includes(status)

const rules: Rules = {
  change_invoice_status: ({ status }) =>
    status === 'sent' || status === 'overdue' ? REMINDERS : null,
  set_advance_paid: () => 'it changes the amount that reminders ask for',
  create_invoice_draft: (input) => invoiceText(input, NO_TEXT),
  update_invoice_draft: invoiceText,
  create_recurring_schedule: autoSend,
  update_recurring_schedule: autoSend,
  resume_recurring_schedule: (_, current) => autoSend(current),
  restore_client: (_, current) =>
    current.hasActiveAutoSend
      ? 'it restarts a schedule that emails invoices'
      : null,
  update_client: (input, current) =>
    input.email === current.email
      ? null
      : 'a new email address redirects future email',
  update_quote: (input, current) =>
    visibleToClient(current.status) && !sameQuoteContent(input, current)
      ? 'it changes what the client was shown'
      : null,
}

/** Why a write has to wait for the owner, or null when it may run at once. */
export function approvalReason<Tool extends ApprovalTool>(
  tool: Tool,
  input: Cases[Tool]['input'],
  current: Cases[Tool]['current'],
): string | null {
  return (rules[tool] as Rules[Tool])(input, current)
}

/** How long a request waits for the owner. */
export const APPROVAL_LIFETIME_MS = 24 * 60 * 60 * 1000

/**
 * Hex SHA-256 of the records a request touches. Approval compares it again,
 * so a record that changed after the request stops it from running.
 */
export async function fingerprintOf(records: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(records)),
  )
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

export type ApprovalChange = { field: string; from: string; to: string }

/** The rows whose value changed. Empty text means none. */
export const changedFields = (
  rows: readonly (readonly [field: string, from: string, to: string])[],
): ApprovalChange[] =>
  rows
    .filter(([, from, to]) => from !== to)
    .map(([field, from, to]) => ({ field, from, to }))

type Line = {
  description: string
  quantity: number
  unitPrice: number
  taxable?: boolean
}

/** One line of text per item, with the price in `currency`. */
export const itemLines = (
  items: readonly Line[],
  format: (minor: number) => string,
) =>
  items
    .map(
      (item) =>
        `${item.quantity} × ${item.description} at ${format(item.unitPrice)}${
          item.taxable === false ? ', not taxed' : ''
        }`,
    )
    .join('\n')

export const yesNo = (value: boolean) => (value ? 'Yes' : 'No')

export const APPROVAL_STATUS_LABELS: Record<McpApprovalStatus, string> = {
  pending: 'Pending',
  executing: 'Running',
  done: 'Approved',
  failed: 'Failed',
  rejected: 'Rejected',
  expired: 'Expired',
}
