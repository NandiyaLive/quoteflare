import type { EmailStatus } from '#/db/schema'

/** Email log statuses the timeline shows. A pending row is still being sent. */
export const TIMELINE_EMAIL_STATUSES = [
  'sent',
  'delivered',
  'bounced',
  'complained',
  'failed',
] as const satisfies readonly EmailStatus[]

export type TimelineEmailStatus = (typeof TIMELINE_EMAIL_STATUSES)[number]

export const EMAIL_STATUS_LABELS: Record<TimelineEmailStatus, string> = {
  sent: 'Sent',
  delivered: 'Delivered',
  bounced: 'Bounced',
  complained: 'Marked as spam',
  failed: 'Failed to send',
}

/** What each email log `type` was, for the invoice and quote timelines. */
const EMAIL_TYPE_LABELS: Record<string, string> = {
  invoice: 'Invoice email',
  due_soon: 'Reminder email: due soon',
  overdue_3: 'Reminder email: 3 days overdue',
  overdue_10: 'Reminder email: 10 days overdue',
  quote_confirmation: 'Request copy to the client',
  quote_notification: 'New request notice to you',
  quote_link: 'Quote email',
  quote_response: 'Answer notice to you',
  quote_reminder: 'Quote reminder email',
}

export const emailTypeLabel = (type: string) =>
  EMAIL_TYPE_LABELS[type] ?? `Email (${type})`

export type TimelineEntry<EventType extends string = string> =
  | {
      kind: 'event'
      id: string
      type: EventType
      detail: string
      createdAt: string
    }
  | {
      kind: 'email'
      id: string
      /** The email log `type`, such as `invoice` or `quote_link`. */
      type: string
      to: string
      status: TimelineEmailStatus
      error: string | null
      createdAt: string
    }

/** Events and emails in one list, newest first. Ties keep events first. */
export function mergeTimeline<EventType extends string>(
  events: {
    id: string
    type: EventType
    detail: string
    createdAt: string
  }[],
  emails: {
    id: string
    type: string
    toAddress: string
    status: string
    error: string | null
    createdAt: string
  }[],
): TimelineEntry<EventType>[] {
  const entries: TimelineEntry<EventType>[] = [
    ...events.map((event) => ({
      kind: 'event' as const,
      id: event.id,
      type: event.type,
      detail: event.detail,
      createdAt: event.createdAt,
    })),
    ...emails
      .filter(
        (email): email is typeof email & { status: TimelineEmailStatus } =>
          (TIMELINE_EMAIL_STATUSES as readonly string[]).includes(email.status),
      )
      .map((email) => ({
        kind: 'email' as const,
        id: email.id,
        type: email.type,
        to: email.toAddress,
        status: email.status,
        error: email.error,
        createdAt: email.createdAt,
      })),
  ]
  // A stable sort, so entries with the same time keep the order above.
  return entries.sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
  )
}
