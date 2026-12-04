import type { InvoiceStatus, QuoteStatus } from '#/db/schema'
import {
  PUBLIC_QUOTE_STATUSES,
  sameQuoteContent,
  type QuoteEditInput,
} from './quotes'

type InvoiceText = { notes: string; paymentLink: string }
type QuoteContent = Pick<QuoteEditInput, 'items' | 'discount'>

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
