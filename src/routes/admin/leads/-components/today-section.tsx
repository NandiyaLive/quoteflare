import { Link } from '@tanstack/react-router'
import {
  daysSince,
  groupTodayLeads,
  isOverdue,
  type LeadActionInput,
} from '#/lib/lead-inputs'
import { localToday } from '#/lib/leads'
import type { LeadRow } from '#/server/leads'
import { useTimeZone } from '@/components/common/date-text'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { LeadSendActions } from './lead-send-actions'

export const lastContactLabel = (
  lead: LeadRow,
  today: string,
  timeZone: string,
) => {
  if (!lead.lastContactedAt) return 'Not contacted yet'
  const contacted = localToday(new Date(lead.lastContactedAt), timeZone)
  const days = daysSince(contacted, today)
  if (days === 0) return 'Contacted today'
  return `Contacted ${days} ${days === 1 ? 'day' : 'days'} ago`
}

export function TodaySection({
  leads,
  today,
  maxFollowUps,
  pendingId,
  onAction,
  onCloseAsNoReply,
  onClose,
}: {
  leads: LeadRow[]
  today: string
  maxFollowUps: number
  pendingId: string | null
  onAction: (action: LeadActionInput) => void
  onCloseAsNoReply: (lead: LeadRow) => void
  onClose: (lead: LeadRow) => void
}) {
  const groups = groupTodayLeads(leads, today)
  const timeZone = useTimeZone()
  // A phone shows these as one line instead of a stack of empty cards.
  const empty = groups.filter((group) => group.leads.length === 0)

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {empty.length > 0 && (
        <p className="text-sm text-muted-foreground sm:hidden">
          Nothing in {empty.map((group) => group.title).join(', ')}.
        </p>
      )}
      {groups.map((group) => (
        <Card
          key={group.id}
          size="sm"
          className={cn(group.leads.length === 0 && 'max-sm:hidden')}
        >
          <CardHeader className="items-center">
            <CardTitle>{group.title}</CardTitle>
            <CardAction className="text-2xl font-semibold tabular-nums">
              {group.leads.length}
            </CardAction>
          </CardHeader>
          <CardContent>
            {group.leads.length === 0 ? (
              <p className="text-xs text-muted-foreground">{group.empty}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {group.leads.map((lead) => (
                  <li key={lead.id}>
                    <Card size="sm">
                      <CardContent className="flex flex-col gap-3">
                        <LeadSendActions
                          lead={lead}
                          maxFollowUps={maxFollowUps}
                          busy={pendingId === lead.id}
                          onAction={onAction}
                          onCloseAsNoReply={() => onCloseAsNoReply(lead)}
                          onClose={() => onClose(lead)}
                          askOnReturn={
                            group.id === 'first_message' ||
                            group.id === 'follow_up'
                          }
                        >
                          <div className="flex flex-col gap-0.5">
                            <p className="flex flex-wrap items-baseline gap-x-1">
                              {lead.name && (
                                <span className="max-w-full truncate font-medium">
                                  {lead.name}
                                </span>
                              )}
                              <span className="max-w-full truncate text-xs text-muted-foreground">
                                {lead.name && '('}
                                <Link
                                  to="/admin/leads/$leadId"
                                  params={{ leadId: lead.id }}
                                  className="underline-offset-4 hover:underline"
                                >
                                  {lead.handle}
                                </Link>
                                {lead.name && ')'}
                              </span>
                            </p>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <span>
                                {lastContactLabel(lead, today, timeZone)}
                              </span>
                              {isOverdue(lead, today) && (
                                <Badge variant="destructive">Overdue</Badge>
                              )}
                            </div>
                          </div>
                        </LeadSendActions>
                      </CardContent>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
