import type { schema } from '#/db'
import { sendWebPush, type VapidKeys } from '#/lib/web-push'

export type PushDevice = typeof schema.pushSubscriptions.$inferSelect

export type PushMessage = {
  title: string
  body: string
  /** A path on this site, opened when the notification is tapped. */
  url: string
  /** A notification with the same tag replaces the earlier one. */
  tag?: string
}

export type DeliverPushResult = {
  sent: number
  failed: number
  /** IDs of devices that answered, or failed for a reason other than being gone. */
  tried: string[]
  /** IDs of devices the push service reports as expired or revoked. */
  gone: string[]
}

/**
 * Sends one message to each device in turn. Deleting the gone devices is left
 * to the caller, so it can batch the delete with its own updates.
 */
export async function deliverPush(
  devices: PushDevice[],
  message: PushMessage,
  deps: { vapid: VapidKeys; origin: string; fetcher?: typeof fetch; now: Date },
): Promise<DeliverPushResult> {
  const result: DeliverPushResult = { sent: 0, failed: 0, tried: [], gone: [] }
  for (const device of devices) {
    const sent = await sendWebPush(device, message, {
      vapid: deps.vapid,
      subject: deps.origin,
      fetcher: deps.fetcher,
      now: deps.now,
    })
    if (sent.ok) {
      result.sent++
      result.tried.push(device.id)
      continue
    }
    result.failed++
    console.error(`push failed: ${sent.error}`)
    if (sent.gone) result.gone.push(device.id)
    else result.tried.push(device.id)
  }
  return result
}
