import { asc, eq, isNull, ne, or } from 'drizzle-orm'
import type { Db } from '#/db'
import { schema } from '#/db'
import { groupTodayLeads } from '#/lib/lead-inputs'
import { localToday } from '#/lib/leads'
import type { JobMessage } from '#/jobs/messages'
import type { VapidKeys } from '#/lib/web-push'
import { deliverPush } from './push'

const { leads, pushSubscriptions } = schema

export type LeadPushDeps = {
  /** Both must be set, or nothing is sent. */
  vapidPublicKey: string | undefined
  vapidPrivateKey: string | undefined
  origin: string
  fetcher?: typeof fetch
}

export type LeadPushSkip =
  'disabled' | 'not_configured' | 'nothing_due' | 'no_subscriptions'

export type LeadPushOutcome = 'sent' | 'gone' | 'skipped'

/**
 * Each push is an external subrequest. The view push in views.ts sends from a
 * request, so it keeps this cap. The daily job queues one message per device
 * and has its own limit.
 */
export const MAX_PUSH_DEVICES_PER_RUN = 5

/**
 * The cron half of the lead push: one `lead-push` message per subscribed
 * device, up to the limit. It follows the same rules as the email: the switch
 * must be on and a lead must be due. Each device gets at most one attempt per
 * day in the business time zone, and a run takes the devices that waited
 * longest, so the rest go first next time.
 */
export async function queueLeadPush(
  db: Db,
  deps: Pick<LeadPushDeps, 'vapidPublicKey' | 'vapidPrivateKey'>,
  now: Date,
  limit: number,
): Promise<{ messages: JobMessage[]; skipped?: LeadPushSkip }> {
  const settings = await db.query.settings.findFirst()
  if (!settings?.sendLeadDigest) return { messages: [], skipped: 'disabled' }
  if (!deps.vapidPublicKey || !deps.vapidPrivateKey) {
    return { messages: [], skipped: 'not_configured' }
  }

  const today = localToday(now, settings.timeZone)
  const groups = groupTodayLeads(await db.select().from(leads), today)
  if (!groups.some((group) => group.leads.length > 0)) {
    return { messages: [], skipped: 'nothing_due' }
  }

  const devices = await db
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(
      or(
        isNull(pushSubscriptions.lastPushedOn),
        ne(pushSubscriptions.lastPushedOn, today),
      ),
    )
    .orderBy(asc(pushSubscriptions.lastPushedOn), asc(pushSubscriptions.id))
    .limit(limit)
  if (devices.length === 0) return { messages: [], skipped: 'no_subscriptions' }
  return {
    messages: devices.map(({ id }) => ({
      type: 'lead-push',
      subscriptionId: id,
      date: today,
    })),
  }
}

/**
 * The consumer of a `lead-push` message. It does nothing when the device was
 * already pushed on that date, or is gone, or no lead is due any more. A device
 * the push service reports as gone is deleted. Any other failure throws, so the
 * queue retries the message, and the device is left unmarked for tomorrow.
 */
export async function sendLeadPushToDevice(
  db: Db,
  deps: LeadPushDeps,
  subscriptionId: string,
  date: string,
  now: Date,
): Promise<LeadPushOutcome> {
  if (!deps.vapidPublicKey || !deps.vapidPrivateKey) return 'skipped'
  const device = (
    await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.id, subscriptionId))
      .limit(1)
  )[0]
  if (!device || device.lastPushedOn === date) return 'skipped'

  const settings = await db.query.settings.findFirst()
  if (!settings?.sendLeadDigest) return 'skipped'
  const groups = groupTodayLeads(await db.select().from(leads), date).filter(
    (group) => group.leads.length > 0,
  )
  const total = groups.reduce((sum, group) => sum + group.leads.length, 0)
  if (total === 0) return 'skipped'

  const message = {
    title: `${total} ${total === 1 ? 'lead' : 'leads'} due today`,
    body: groups
      .map((group) => `${group.title}: ${group.leads.length}`)
      .join(', '),
    url: '/admin/leads',
  }
  const vapid: VapidKeys = {
    publicKey: deps.vapidPublicKey,
    privateKey: deps.vapidPrivateKey,
  }
  const result = await deliverPush([device], message, {
    vapid,
    origin: deps.origin,
    fetcher: deps.fetcher,
    now,
  })
  if (result.gone.length > 0) {
    await db
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.id, device.id))
    return 'gone'
  }
  if (result.sent === 0) throw new Error('The push was not delivered.')
  await db
    .update(pushSubscriptions)
    .set({ lastPushedOn: date })
    .where(eq(pushSubscriptions.id, device.id))
  return 'sent'
}
