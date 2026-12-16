import { DEFAULT_CURRENCY } from '#/lib/settings'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { Db } from '#/db'
import { schema } from '#/db'
import type { RecurringItem } from '#/db/schema'
import { minorToDecimal } from '#/lib/decimal'
import { createId } from '#/lib/id'
import { computeInvoiceTotals } from '#/lib/invoices'
import type { RecurringData, RecurringFormValues } from '#/lib/recurring'

import { batch } from './invoices'
import { getQuote } from './quotes'

const { recurringSchedules, clients } = schema

export type RecurringRow = {
  id: string
  clientId: string
  clientName: string
  clientCompany: string
  interval: (typeof recurringSchedules.$inferSelect)['interval']
  nextRunDate: string
  autoSend: boolean
  active: boolean
  endDate: string | null
  maxRuns: number | null
  runCount: number
  items: RecurringItem[]
  total: number
  currency: string
}

export type SaveRecurringResult =
  { ok: true; id: string } | { ok: false; error: string }

export async function listSchedules(
  db: Db,
  id?: string,
  known?: { taxRateBps: number; currency: string } | undefined | null,
): Promise<RecurringRow[]> {
  const [rows, settings] = await Promise.all([
    db
      .select({
        id: recurringSchedules.id,
        clientId: recurringSchedules.clientId,
        clientName: clients.name,
        clientCompany: clients.company,
        interval: recurringSchedules.interval,
        nextRunDate: recurringSchedules.nextRunDate,
        autoSend: recurringSchedules.autoSend,
        active: recurringSchedules.active,
        endDate: recurringSchedules.endDate,
        maxRuns: recurringSchedules.maxRuns,
        runCount: recurringSchedules.runCount,
        items: recurringSchedules.items,
      })
      .from(recurringSchedules)
      .innerJoin(clients, eq(clients.id, recurringSchedules.clientId))
      .where(id === undefined ? undefined : eq(recurringSchedules.id, id))
      .orderBy(asc(recurringSchedules.nextRunDate), asc(recurringSchedules.id)),
    // The dashboard already has the settings row and passes it in.
    known === undefined ? db.query.settings.findFirst() : known,
  ])
  return rows.map((row) => ({
    ...row,
    total: computeInvoiceTotals(row.items, settings?.taxRateBps ?? 0, 0).total,
    currency: settings?.currency ?? DEFAULT_CURRENCY,
  }))
}

export async function getSchedule(
  db: Db,
  id: string,
): Promise<RecurringFormValues | null> {
  const row = (
    await db
      .select()
      .from(recurringSchedules)
      .where(eq(recurringSchedules.id, id))
      .limit(1)
  )[0]
  if (!row) return null
  return {
    id: row.id,
    clientId: row.clientId,
    interval: row.interval,
    nextRunDate: row.nextRunDate,
    autoSend: row.autoSend,
    endDate: row.endDate ?? '',
    maxRuns: row.maxRuns === null ? '' : String(row.maxRuns),
    items: row.items.map((item) => ({
      description: item.description,
      quantity: String(item.quantity),
      unitPrice: minorToDecimal(item.unitPrice),
      taxable: item.taxable ?? true,
    })),
  }
}

type ScheduleClient =
  | {
      ok: true
      clientId: string
      /** Made from the quote's contact when the schedule is saved. */
      newClient: typeof clients.$inferInsert | null
      clientName: string
      /** The client or quote row it came from, for approval checks. */
      source: unknown
    }
  | { ok: false; error: string }

/** The client a schedule would bill, or why it cannot be saved. Writes nothing. */
export async function resolveScheduleClient(
  db: Db,
  data: Pick<RecurringData, 'id' | 'clientId' | 'quoteId'>,
): Promise<ScheduleClient> {
  let clientId = data.clientId
  let newClient: typeof clients.$inferInsert | null = null
  let quote: Awaited<ReturnType<typeof getQuote>> | null = null
  if (!clientId) {
    quote = data.quoteId ? ((await getQuote(db, data.quoteId)) ?? null) : null
    if (!quote) return { ok: false, error: 'Choose an existing client.' }
    const match = (
      await db
        .select()
        .from(clients)
        .where(sql`lower(${clients.email}) = lower(${quote.contactEmail})`)
        .orderBy(asc(clients.archived), asc(clients.id))
    )[0]
    if (match?.archived) {
      return {
        ok: false,
        error: `${match.name} is archived. Restore the client first.`,
      }
    }
    clientId = match?.id ?? createId()
    if (!match) {
      newClient = {
        id: clientId,
        name: quote.contactName,
        email: quote.contactEmail,
        phone: quote.contactPhone,
      }
    }
  }

  const client = newClient
    ? null
    : (
        await db.select().from(clients).where(eq(clients.id, clientId)).limit(1)
      )[0]
  if (!newClient && !client) {
    return { ok: false, error: 'Choose an existing client.' }
  }

  const existing = data.id
    ? (
        await db
          .select({ clientId: recurringSchedules.clientId })
          .from(recurringSchedules)
          .where(eq(recurringSchedules.id, data.id))
          .limit(1)
      )[0]
    : null
  if (data.id && !existing) return { ok: false, error: 'Schedule not found.' }
  if (client?.archived && clientId !== existing?.clientId) {
    return {
      ok: false,
      error: 'Archived clients cannot be invoiced. Restore the client first.',
    }
  }
  return {
    ok: true,
    clientId,
    newClient,
    clientName: client?.name ?? newClient?.name ?? '',
    source: client ?? quote,
  }
}

export async function saveSchedule(
  db: Db,
  data: RecurringData,
): Promise<SaveRecurringResult> {
  const resolved = await resolveScheduleClient(db, data)
  if (!resolved.ok) return resolved
  const { clientId, newClient } = resolved

  const columns = {
    clientId,
    interval: data.interval,
    nextRunDate: data.nextRunDate,
    autoSend: data.autoSend,
    endDate: data.endDate || null,
    maxRuns: data.maxRuns,
    items: data.items.map((item): RecurringItem => ({
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      taxable: item.taxable,
    })),
  }

  if (data.id) {
    await db
      .update(recurringSchedules)
      .set(columns)
      .where(eq(recurringSchedules.id, data.id))
    return { ok: true, id: data.id }
  }
  const id = createId()
  await batch(db, [
    ...(newClient ? [db.insert(clients).values(newClient)] : []),
    db.insert(recurringSchedules).values({ id, ...columns }),
  ])
  return { ok: true, id }
}

export async function setScheduleActive(
  db: Db,
  id: string,
  active: boolean,
): Promise<boolean> {
  const updated = await db
    .update(recurringSchedules)
    .set({ active })
    .where(eq(recurringSchedules.id, id))
    .returning({ id: recurringSchedules.id })
  return updated.length > 0
}

/** Whether the daily job emails this client's invoices. */
export async function hasActiveAutoSend(db: Db, clientId: string) {
  const rows = await db
    .select({ id: recurringSchedules.id })
    .from(recurringSchedules)
    .where(
      and(
        eq(recurringSchedules.clientId, clientId),
        eq(recurringSchedules.active, true),
        eq(recurringSchedules.autoSend, true),
      ),
    )
    .limit(1)
  return rows.length > 0
}
