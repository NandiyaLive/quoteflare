import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { formatMoment } from '#/lib/format'
import {
  EMAIL_STATUS_LABELS,
  emailTypeLabel,
  type TimelineEmailStatus,
  type TimelineEntry,
} from '#/lib/timeline'

const STATUS_VARIANTS: Record<
  TimelineEmailStatus,
  'secondary' | 'outline' | 'destructive'
> = {
  sent: 'outline',
  delivered: 'secondary',
  bounced: 'destructive',
  complained: 'destructive',
  failed: 'destructive',
}

/** An invoice's or quote's events and emails, newest first, as the store gives them. */
export function TimelineCard<EventType extends string>({
  title,
  entries,
  eventLabels,
  testId,
}: {
  title: string
  entries: TimelineEntry<EventType>[]
  eventLabels: Record<EventType, string>
  testId?: string
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>Newest first. Times are in UTC.</CardDescription>
      </CardHeader>
      <CardContent>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing yet.</p>
        ) : (
          <ol className="flex flex-col gap-3 text-sm" data-testid={testId}>
            {entries.map((entry) => (
              <li
                key={`${entry.kind}-${entry.id}`}
                className="flex flex-col"
                data-kind={entry.kind}
              >
                {entry.kind === 'event' ? (
                  <>
                    <span className="font-medium">
                      {eventLabels[entry.type]}
                    </span>
                    {entry.detail && (
                      <span className="text-muted-foreground">
                        {entry.detail}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {emailTypeLabel(entry.type)}
                      <Badge variant={STATUS_VARIANTS[entry.status]}>
                        {EMAIL_STATUS_LABELS[entry.status]}
                      </Badge>
                    </span>
                    <span className="wrap-break-word text-muted-foreground">
                      To {entry.to}
                    </span>
                    {entry.status === 'failed' && entry.error && (
                      <span className="wrap-break-word text-destructive">
                        {entry.error}
                      </span>
                    )}
                  </>
                )}
                <time
                  dateTime={entry.createdAt}
                  className="text-muted-foreground"
                >
                  {formatMoment(entry.createdAt)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
