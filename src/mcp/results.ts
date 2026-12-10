import type {
  CallToolResult,
  ToolAnnotations,
} from '@modelcontextprotocol/server'
import { formatMinor } from '#/lib/decimal'
import type { TimelineEntry } from '#/lib/timeline'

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
  approval: 'approvals',
} as const

export const adminUrls = (origin: string) => ({
  record: (kind: keyof typeof SECTIONS, id: string) =>
    `${origin}/admin/${SECTIONS[kind]}/${encodeURIComponent(id)}`,
  /** For records without a page of their own. */
  page: (
    section:
      'quotes' | 'services' | 'packages' | 'invoices/new' | 'recurring/new',
  ) => `${origin}/admin/${section}`,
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

const WRITE: ToolAnnotations = { readOnlyHint: false, openWorldHint: false }

/** Adds a record. A retry adds another one. */
export const CREATE: ToolAnnotations = {
  ...WRITE,
  destructiveHint: false,
  idempotentHint: false,
}

/** Adds a record once. A retry returns the same one. */
export const CREATE_ONCE: ToolAnnotations = {
  ...WRITE,
  destructiveHint: false,
  idempotentHint: true,
}

/** Overwrites or changes the state of a record. */
export const CHANGE: ToolAnnotations = {
  ...WRITE,
  destructiveHint: true,
  idempotentHint: true,
}

/** A timeline entry as a tool returns it. `email` is the email log type. */
export const timelineResult = (entry: TimelineEntry) =>
  entry.kind === 'event'
    ? {
        kind: entry.kind,
        type: entry.type,
        detail: entry.detail,
        createdAt: entry.createdAt,
      }
    : {
        kind: entry.kind,
        email: entry.type,
        to: entry.to,
        status: entry.status,
        error: entry.error,
        createdAt: entry.createdAt,
      }
