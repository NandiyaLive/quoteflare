import type {
  CallToolResult,
  ToolAnnotations,
} from '@modelcontextprotocol/server'
import { formatMinor } from '#/lib/decimal'

/** `amount` is in minor units. */
export const money = (amount: number, currency: string) => ({
  amount,
  formatted: formatMinor(amount, currency),
})

const SECTIONS = {
  client: 'clients',
  invoice: 'invoices',
  quote: 'quotes',
  schedule: 'recurring',
  lead: 'leads',
} as const

/** Links to the admin page of a record, on the app's own origin. */
export const adminUrls = (origin: string) => ({
  record: (kind: keyof typeof SECTIONS, id: string) =>
    `${origin}/admin/${SECTIONS[kind]}/${encodeURIComponent(id)}`,
  /** For records without a page of their own. */
  page: (section: 'quotes' | 'services' | 'packages') =>
    `${origin}/admin/${section}`,
  settings: `${origin}/admin/settings`,
})

export type AdminUrls = ReturnType<typeof adminUrls>

/** A failure whose message is meant for the model. */
export class ToolError extends Error {}

export const jsonResult = (data: Record<string, unknown>): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data,
})

export const errorResult = (message: string): CallToolResult => ({
  content: [{ type: 'text', text: message }],
  isError: true,
})

/** Annotations are hints to the client and protect nothing. */
export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}
