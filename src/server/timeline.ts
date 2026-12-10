import { desc, eq } from 'drizzle-orm'
import type { Db } from '#/db'
import { schema } from '#/db'
import type { InvoiceEventType, QuoteEventType } from '#/db/schema'
import { mergeTimeline, type TimelineEntry } from '#/lib/timeline'
import { listInvoiceEvents } from './invoices'
import { listQuoteEvents } from './quotes'

const { emailLog } = schema

const emailColumns = {
  id: emailLog.id,
  type: emailLog.type,
  toAddress: emailLog.toAddress,
  status: emailLog.status,
  error: emailLog.error,
  createdAt: emailLog.createdAt,
}

export type InvoiceTimeline = TimelineEntry<InvoiceEventType>[]
export type QuoteTimeline = TimelineEntry<QuoteEventType>[]

/** The invoice's events and its email log rows, newest first. */
export async function getInvoiceTimeline(
  db: Db,
  invoiceId: string,
): Promise<InvoiceTimeline> {
  const [events, emails] = await Promise.all([
    listInvoiceEvents(db, invoiceId),
    db
      .select(emailColumns)
      .from(emailLog)
      .where(eq(emailLog.invoiceId, invoiceId))
      .orderBy(desc(emailLog.createdAt)),
  ])
  return mergeTimeline(events, emails)
}

/** The quote's events and its email log rows, newest first. */
export async function getQuoteTimeline(
  db: Db,
  quoteId: string,
): Promise<QuoteTimeline> {
  const [events, emails] = await Promise.all([
    listQuoteEvents(db, quoteId),
    db
      .select(emailColumns)
      .from(emailLog)
      .where(eq(emailLog.quoteId, quoteId))
      .orderBy(desc(emailLog.createdAt)),
  ])
  return mergeTimeline(events, emails)
}
