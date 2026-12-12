import {
  createFileRoute,
  Link,
  notFound,
  useRouter,
} from '@tanstack/react-router'
import { useState } from 'react'
import { ExternalLinkIcon } from 'lucide-react'
import BackButton from '@/components/common/back-button'
import PageHeader from '@/components/common/page-header'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Moment, useToday } from '@/components/common/date-text'
import { formatDatesInText, formatDay } from '@/lib/format'
import {
  isOpenLead,
  leadClientPrefill,
  LEAD_CLOSE_REASON_LABELS,
  LEAD_EVENT_LABELS,
  addDays,
} from '#/lib/leads'
import { daysSince, isOverdue } from '#/lib/lead-inputs'
import { getLeadDetail } from '#/server/leads-actions'
import { ClientDialog } from '../../clients/-components/client-dialog'
import { CloseLeadDialog } from '../-components/close-lead-dialog'
import { LeadActionButtons } from '../-components/lead-action-buttons'
import { LeadDetailsForm } from '../-components/lead-details-form'
import { PlatformBadge, StatusBadge } from '../-components/lead-badges'
import { useLeadActions } from '../-components/use-lead-actions'
import { adminHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/leads/$leadId/')({
  staticData: { breadcrumb: 'Lead' },
  loader: async ({ params }) => {
    const detail = await getLeadDetail({ data: params.leadId })
    if (!detail) throw notFound()
    return { ...detail, crumb: detail.lead.handle }
  },
  head: ({ loaderData }) => adminHead(loaderData?.crumb ?? 'Lead'),
  notFoundComponent: () => (
    <p className="text-muted-foreground">This lead does not exist.</p>
  ),
  component: LeadPage,
})

function LeadPage() {
  const { lead, client, quote, events, maxFollowUps } = Route.useLoaderData()
  const router = useRouter()
  const { run, closeAsNoReply, pendingId, dialog } = useLeadActions()
  const [closing, setClosing] = useState(false)
  const [makingClient, setMakingClient] = useState(false)
  const busy = pendingId === lead.id
  const today = useToday()
  const overdueDays = isOverdue(lead, today)
    ? daysSince(lead.nextActionOn!, today)
    : 0
  const reschedule = (date: string) =>
    void run({ type: 'reschedule', id: lead.id, date })
  // A replied lead's next step is the client or the quote, not "Won".
  const makeClient = lead.status === 'replied' && !lead.clientId
  const createQuote =
    lead.status === 'replied' && Boolean(lead.clientId) && !lead.quoteId

  return (
    <>
      <PageHeader
        back={
          <BackButton link={<Link to="/admin/leads" />}>
            Back to leads
          </BackButton>
        }
        title={lead.handle}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <PlatformBadge platform={lead.platform} />
            <StatusBadge status={lead.status} />
            {lead.closeReason && LEAD_CLOSE_REASON_LABELS[lead.closeReason]}
          </span>
        }
      >
        <Button
          variant="outline"
          nativeButton={false}
          render={
            <a
              href={lead.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
            />
          }
        >
          <ExternalLinkIcon />
          Open profile
        </Button>
      </PageHeader>

      <Card>
        <CardHeader>
          <CardTitle>Next step</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            {lead.nextActionOn
              ? `Next action ${formatDay(lead.nextActionOn)}.`
              : 'No next action.'}{' '}
            {overdueDays > 0 && (
              <span className="font-medium text-destructive">
                Overdue by {overdueDays} {overdueDays === 1 ? 'day' : 'days'}
                .{' '}
              </span>
            )}
            Follow-ups sent: {lead.followUps} of {maxFollowUps}. Not-seen
            checks: {lead.unseenChecks}.
          </p>
          <LeadActionButtons
            lead={lead}
            maxFollowUps={maxFollowUps}
            busy={busy}
            onAction={(action) => void run(action)}
            onCloseAsNoReply={() => void closeAsNoReply(lead)}
            onClose={() => setClosing(true)}
            secondary={makeClient || createQuote}
          />
          {makeClient && (
            <div>
              <Button disabled={busy} onClick={() => setMakingClient(true)}>
                Make client
              </Button>
            </div>
          )}
          {createQuote && (
            <div>
              <Button
                nativeButton={false}
                render={
                  <Link
                    to="/admin/quotes/new"
                    search={{ clientId: lead.clientId!, leadId: lead.id }}
                  />
                }
              >
                Create quote
              </Button>
            </div>
          )}
          {!isOpenLead(lead.status) && (
            <div>
              <Button
                disabled={busy}
                onClick={() => void run({ type: 'reopen', id: lead.id })}
              >
                Reopen
              </Button>
            </div>
          )}
          {isOpenLead(lead.status) && (
            // Keyed so the date field follows the lead after any action.
            <RescheduleForm
              key={lead.nextActionOn}
              current={lead.nextActionOn}
              today={today}
              busy={busy}
              onReschedule={reschedule}
            />
          )}
        </CardContent>
      </Card>

      {(client || quote) && (
        <Card>
          <CardHeader>
            <CardTitle>Client and quote</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            {client && (
              <p>
                Client:{' '}
                <Link
                  to="/admin/clients/$clientId"
                  params={{ clientId: client.id }}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {client.name}
                </Link>
                {client.archived && ' (archived)'}
              </p>
            )}
            {quote && (
              <p>
                Quote:{' '}
                <Link
                  to="/admin/quotes/$quoteId"
                  params={{ quoteId: quote.id }}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {quote.number ?? 'Quote'}
                </Link>
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <LeadDetailsForm lead={lead} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Timeline</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col gap-3">
              {events.map((event) => (
                <li key={event.id} className="flex flex-col text-sm">
                  <span className="font-medium">
                    {LEAD_EVENT_LABELS[event.type]}
                    {event.detail && (
                      <span className="font-normal text-muted-foreground">
                        {' '}
                        {event.type === 'closed'
                          ? (LEAD_CLOSE_REASON_LABELS[
                              event.detail as keyof typeof LEAD_CLOSE_REASON_LABELS
                            ] ?? event.detail)
                          : formatDatesInText(event.detail)}
                      </span>
                    )}
                  </span>
                  <span className="text-muted-foreground">
                    <Moment at={event.createdAt} />
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>

      <CloseLeadDialog
        lead={closing ? lead : null}
        onClose={() => setClosing(false)}
        onConfirm={async (id, reason) => {
          const ok = await run({ type: 'close', id, reason })
          if (ok) await router.invalidate()
        }}
      />
      <ClientDialog
        open={makingClient}
        client={leadClientPrefill(lead)}
        leadId={lead.id}
        onClose={() => setMakingClient(false)}
      />
      {dialog}
    </>
  )
}

const RESCHEDULE_PRESETS = [
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 days', days: 3 },
  { label: 'Next week', days: 7 },
]

function RescheduleForm({
  current,
  today,
  busy,
  onReschedule,
}: {
  current: string | null
  today: string
  busy: boolean
  onReschedule: (date: string) => void
}) {
  const [date, setDate] = useState(current ?? '')
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (date) onReschedule(date)
      }}
    >
      <Field className="w-auto">
        <FieldLabel htmlFor="lead-reschedule">Reschedule</FieldLabel>
        <Input
          id="lead-reschedule"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </Field>
      <Button
        type="submit"
        variant="outline"
        disabled={busy || !date || date === current}
      >
        Reschedule
      </Button>
      <ButtonGroup aria-label="Reschedule from today">
        {RESCHEDULE_PRESETS.map(({ label, days }) => (
          <Button
            key={days}
            type="button"
            variant="outline"
            disabled={busy || addDays(today, days) === current}
            onClick={() => onReschedule(addDays(today, days))}
          >
            {label}
          </Button>
        ))}
      </ButtonGroup>
    </form>
  )
}
