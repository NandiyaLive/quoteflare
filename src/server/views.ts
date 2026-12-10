import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '#/db'
import { schema } from '#/db'
import { createId, isPublicToken } from '#/lib/id'
import { PUBLIC_QUOTE_STATUSES } from '#/lib/quotes'
import { batch } from './invoices'
import { MAX_PUSH_DEVICES_PER_RUN } from './lead-push'
import { deliverPush, type PushMessage } from './push'

const {
  invoices,
  invoiceEvents,
  quotes,
  quoteEvents,
  clients,
  pushSubscriptions,
} = schema

export const viewBeaconSchema = z.strictObject({
  kind: z.enum(['invoice', 'quote']),
  token: z.string().refine(isPublicToken),
})

export type ViewBeacon = z.output<typeof viewBeaconSchema>

/** A repeat view adds a timeline entry only when the last one is older than this. */
export const VIEW_EVENT_GAP_MS = 60 * 60 * 1000

export type RecordedView = {
  kind: ViewBeacon['kind']
  id: string
  /** True when this was the first view of the invoice or quote. */
  first: boolean
}

/**
 * Counts a view of a client link: sets the first and last view times and adds
 * 1 to the count. Only links the client can open count, which are non-draft
 * invoices and quotes in a public status. A `viewed` event is written on the
 * first view, and after that only when the previous view is more than an hour
 * old. Returns null when the token matches nothing.
 */
export async function recordView(
  db: Db,
  { kind, token }: ViewBeacon,
  now = new Date(),
): Promise<RecordedView | null> {
  if (!isPublicToken(token)) return null
  const at = now.toISOString()
  const quietSince = new Date(now.getTime() - VIEW_EVENT_GAP_MS).toISOString()

  // The event goes first in the batch, so its condition reads the previous
  // `last_viewed_at`, before the update below moves it.
  if (kind === 'invoice') {
    const match = and(
      eq(invoices.publicToken, token),
      ne(invoices.status, 'draft'),
    )
    const [, [row]] = await batch(db, [
      db
        .insert(invoiceEvents)
        .select(
          sql`select ${createId()}, ${invoices.id}, 'viewed', '', ${at} from ${invoices} where ${match} and (${invoices.lastViewedAt} is null or ${invoices.lastViewedAt} < ${quietSince})`,
        ),
      db
        .update(invoices)
        .set({
          viewedAt: sql`coalesce(${invoices.viewedAt}, ${at})`,
          lastViewedAt: at,
          viewCount: sql`${invoices.viewCount} + 1`,
        })
        .where(match)
        .returning({ id: invoices.id, viewCount: invoices.viewCount }),
    ])
    const updated = row as { id: string; viewCount: number } | undefined
    return updated
      ? { kind, id: updated.id, first: updated.viewCount === 1 }
      : null
  }

  const match = and(
    eq(quotes.publicToken, token),
    inArray(quotes.status, [...PUBLIC_QUOTE_STATUSES]),
  )
  const [, [row]] = await batch(db, [
    db
      .insert(quoteEvents)
      .select(
        sql`select ${createId()}, ${quotes.id}, 'viewed', '', ${at} from ${quotes} where ${match} and (${quotes.lastViewedAt} is null or ${quotes.lastViewedAt} < ${quietSince})`,
      ),
    db
      .update(quotes)
      .set({
        viewedAt: sql`coalesce(${quotes.viewedAt}, ${at})`,
        lastViewedAt: at,
        viewCount: sql`${quotes.viewCount} + 1`,
      })
      .where(match)
      .returning({ id: quotes.id, viewCount: quotes.viewCount }),
  ])
  const updated = row as { id: string; viewCount: number } | undefined
  return updated
    ? { kind, id: updated.id, first: updated.viewCount === 1 }
    : null
}

/** The push for a first view, for example "INV-2026-0007 was opened by Acme". */
export async function viewPushMessage(
  db: Db,
  view: RecordedView,
): Promise<PushMessage | null> {
  if (view.kind === 'invoice') {
    const [row] = await db
      .select({
        number: invoices.number,
        name: clients.name,
        company: clients.company,
      })
      .from(invoices)
      .innerJoin(clients, eq(clients.id, invoices.clientId))
      .where(eq(invoices.id, view.id))
      .limit(1)
    if (!row) return null
    return {
      title: 'Invoice opened',
      body: `${row.number} was opened by ${row.company || row.name}`,
      url: `/admin/invoices/${view.id}`,
      tag: `view-${view.id}`,
    }
  }
  const [row] = await db
    .select({
      number: quotes.number,
      name: quotes.contactName,
      company: quotes.contactCompany,
    })
    .from(quotes)
    .where(eq(quotes.id, view.id))
    .limit(1)
  if (!row) return null
  const who = row.company || row.name
  return {
    title: 'Quote opened',
    body: row.number
      ? `${row.number} was opened by ${who}`
      : `The quote for ${who} was opened`,
    url: `/admin/quotes/${view.id}`,
    tag: `view-${view.id}`,
  }
}

export type ViewPushDeps = {
  /** Both must be set, or nothing is sent. */
  vapidPublicKey: string | undefined
  vapidPrivateKey: string | undefined
  origin: string
  fetcher?: typeof fetch
}

export type ViewPushResult = {
  sent: number
  failed: number
  removed: number
  skipped?: 'not_first' | 'not_configured' | 'no_subscriptions'
}

/**
 * Tells subscribed devices that a client opened a link for the first time.
 * Like the lead digest, it tries at most MAX_PUSH_DEVICES_PER_RUN devices,
 * newest first, and deletes the ones the push service reports as gone.
 */
export async function sendViewPush(
  db: Db,
  view: RecordedView,
  deps: ViewPushDeps,
  now = new Date(),
  limit = MAX_PUSH_DEVICES_PER_RUN,
): Promise<ViewPushResult> {
  const none = { sent: 0, failed: 0, removed: 0 }
  if (!view.first) return { ...none, skipped: 'not_first' }
  if (!deps.vapidPublicKey || !deps.vapidPrivateKey) {
    return { ...none, skipped: 'not_configured' }
  }
  const devices = await db
    .select()
    .from(pushSubscriptions)
    .orderBy(desc(pushSubscriptions.createdAt), desc(pushSubscriptions.id))
    .limit(limit)
  if (devices.length === 0) return { ...none, skipped: 'no_subscriptions' }
  const message = await viewPushMessage(db, view)
  if (!message) return none

  const { sent, failed, gone } = await deliverPush(devices, message, {
    vapid: {
      publicKey: deps.vapidPublicKey,
      privateKey: deps.vapidPrivateKey,
    },
    origin: deps.origin,
    fetcher: deps.fetcher,
    now,
  })
  if (gone.length > 0) {
    await db
      .delete(pushSubscriptions)
      .where(inArray(pushSubscriptions.id, gone))
  }
  return { sent, failed, removed: gone.length }
}
