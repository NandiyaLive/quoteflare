import {
  createFileRoute,
  Link,
  notFound,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { getQuoteDetail } from '#/server/quote-actions'
import { ExternalLinkIcon, PrinterIcon } from 'lucide-react'
import { useState } from 'react'
import { useConfirm } from '@/components/common/confirm-dialog'
import BackButton from '@/components/common/back-button'
import { PrintPortal, printPortal } from '@/components/common/print-portal'
import PageHeader from '@/components/common/page-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { formatDate } from '@/lib/format'
import { StoredQuoteDocument } from '@/components/quote/stored-quote-document'
import { formatMinor } from '#/lib/decimal'
import {
  MAX_ADVANCE_PERCENT,
  MIN_ADVANCE_PERCENT,
  todayIso,
} from '#/lib/invoices'
import {
  EDITABLE_QUOTE_STATUSES,
  INVOICEABLE_QUOTE_STATUSES,
  QUOTE_EVENT_LABELS,
  PUBLIC_QUOTE_STATUSES,
  quoteRecurringIntervals,
  SENDABLE_QUOTE_STATUSES,
} from '#/lib/quotes'
import { RECURRING_INTERVAL_LABELS } from '#/lib/recurring'
import { DuplicateButton } from '@/components/common/duplicate-button'
import {
  convertQuoteAction,
  duplicateQuoteAction,
  sendQuoteAction,
  setQuoteStatusAction,
} from '#/server/quote-actions'
import { QuoteStatusBadge } from '../-components/quote-status-badge'
import { toast } from 'sonner'
import { callAction } from '#/lib/action-errors'

export const Route = createFileRoute('/admin/quotes/$quoteId/')({
  staticData: { breadcrumb: 'Quote' },
  // A duplicate opens on this route, so its page starts with fresh state.
  remountDeps: ({ params }) => params.quoteId,
  loader: async ({ params }) => {
    const detail = await getQuoteDetail({ data: params.quoteId })
    if (!detail) throw notFound()
    return { ...detail, crumb: `Quote from ${detail.quote.contactName}` }
  },
  notFoundComponent: () => (
    <p className="text-muted-foreground">This quote does not exist.</p>
  ),
  component: QuotePage,
})

function QuotePage() {
  const { quote, invoice, events, business, fallbackTaxRateBps } =
    Route.useLoaderData()
  const router = useRouter()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [advance, setAdvance] = useState(false)
  const [advancePercent, setAdvancePercent] = useState('50')
  const percent = Number(advancePercent)
  const advanceValid =
    Number.isInteger(percent) &&
    percent >= MIN_ADVANCE_PERCENT &&
    percent <= MAX_ADVANCE_PERCENT
  const { breakdown, currency } = quote
  const recurringIntervals = breakdown ? quoteRecurringIntervals(breakdown) : []

  const canSend =
    !invoice &&
    breakdown !== null &&
    breakdown.lines.length > 0 &&
    (SENDABLE_QUOTE_STATUSES as readonly string[]).includes(quote.status)
  const canInvoice =
    !invoice &&
    (INVOICEABLE_QUOTE_STATUSES as readonly string[]).includes(quote.status)
  const canEdit =
    !invoice &&
    breakdown !== null &&
    (EDITABLE_QUOTE_STATUSES as readonly string[]).includes(quote.status)
  const canDismiss = canInvoice || quote.status === 'declined'
  const showLink =
    quote.publicToken &&
    (PUBLIC_QUOTE_STATUSES as readonly string[]).includes(quote.status)

  const quoteDocument = breakdown && (
    <StoredQuoteDocument
      quote={{ ...quote, breakdown }}
      business={business}
      fallbackTaxRateBps={fallbackTaxRateBps}
    />
  )

  const { confirm, dialog } = useConfirm()

  const change = async (status: 'new' | 'dismissed') => {
    if (
      status === 'dismissed' &&
      !(await confirm({
        title: 'Dismiss this quote?',
        description: 'You can reopen it later from the quote page.',
        confirmLabel: 'Dismiss quote',
      }))
    )
      return
    setBusy(true)
    try {
      const result = await callAction(
        () => setQuoteStatusAction({ data: { id: quote.id, status } }),
        'Could not update the quote. Try again.',
      )
      if (result?.ok)
        toast.success(status === 'new' ? 'Quote reopened.' : 'Quote dismissed.')
      else if (result) toast.error('This quote can no longer be changed.')
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  const sendQuote = async () => {
    if (
      !(await confirm({
        title: 'Send this quote?',
        description: `The client receives an email with a link to the quote.`,
        confirmLabel: 'Send quote',
        destructive: false,
      }))
    )
      return
    setBusy(true)
    try {
      const result = await callAction(
        () => sendQuoteAction({ data: { id: quote.id } }),
        'Could not send the quote. Try again.',
      )
      if (!result) return
      if (result.ok) {
        toast.success(`Quote sent to ${result.to}.`)
        await router.invalidate()
      } else toast.error(result.error)
    } finally {
      setBusy(false)
    }
  }

  const createInvoice = async () => {
    if (
      !(await confirm({
        title: 'Create an invoice from this quote?',
        description:
          'The quote is marked as converted and can no longer be edited.',
        confirmLabel: 'Create invoice',
        destructive: false,
      }))
    )
      return
    setBusy(true)
    try {
      const result = await callAction(
        () =>
          convertQuoteAction({
            data: {
              id: quote.id,
              today: todayIso(),
              advancePercent: advance ? percent : null,
            },
          }),
        'Could not create the invoice. Try again.',
      )
      if (!result) return
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      await navigate({
        to: '/admin/invoices/$invoiceId',
        params: { invoiceId: result.invoiceId },
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex w-full flex-col gap-8">
      <PageHeader
        back={
          <BackButton
            link={<Link to="/admin/quotes" search={{ status: 'all' }} />}
          >
            Back to quotes
          </BackButton>
        }
        title={`Quote from ${quote.contactName}`}
        description={
          <span className="inline-flex items-center gap-2">
            {quote.number && <span>{quote.number}</span>}
            <QuoteStatusBadge status={quote.status} />
            {formatDate(quote.createdAt)}
          </span>
        }
      >
        {invoice && (
          <Button
            variant="outline"
            nativeButton={false}
            render={
              <Link
                to="/admin/invoices/$invoiceId"
                params={{ invoiceId: invoice.id }}
              />
            }
          >
            View invoice {invoice.number}
          </Button>
        )}
        {quote.status !== 'dismissed' &&
          recurringIntervals.map((interval) => (
            <Button
              key={interval}
              variant="outline"
              nativeButton={false}
              render={
                <Link
                  to="/admin/recurring/new"
                  search={{ quoteId: quote.id, interval }}
                />
              }
            >
              Create recurring schedule
              {recurringIntervals.length > 1 &&
                ` (${RECURRING_INTERVAL_LABELS[interval]})`}
            </Button>
          ))}
        {breakdown && (
          <Button
            variant="outline"
            onClick={() => printPortal(quote.number ?? quote.id)}
          >
            <PrinterIcon data-icon="inline-start" />
            Print
          </Button>
        )}
        {breakdown && (
          <DuplicateButton
            title="Duplicate this quote?"
            description="The copy is a new unsent quote with the same client details, text, settings and items. You can edit it before sending."
            duplicate={() => duplicateQuoteAction({ data: { id: quote.id } })}
            onCopied={(id) =>
              navigate({
                to: '/admin/quotes/$quoteId',
                params: { quoteId: id },
              })
            }
          />
        )}
        {canDismiss && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void change('dismissed')}
          >
            Dismiss
          </Button>
        )}
        {canEdit && (
          <Button
            variant="outline"
            nativeButton={false}
            render={
              <Link
                to="/admin/quotes/$quoteId/edit"
                params={{ quoteId: quote.id }}
              />
            }
          >
            Edit
          </Button>
        )}
        {canSend && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void sendQuote()}
          >
            {quote.status === 'new' ? 'Send quote' : 'Resend quote'}
          </Button>
        )}
        {canInvoice && (
          <Button
            disabled={busy || (advance && !advanceValid)}
            onClick={() => void createInvoice()}
          >
            Create invoice
          </Button>
        )}
        {quote.status === 'dismissed' && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void change('new')}
          >
            Reopen
          </Button>
        )}
      </PageHeader>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
        <Card>
          <CardContent className="flex flex-col gap-6">
            {breakdown ? (
              <div data-testid="quote-preview" className="overflow-x-auto">
                {quoteDocument}
              </div>
            ) : (
              <p className="text-muted-foreground">
                No itemised breakdown was stored. Total{' '}
                {formatMinor(quote.total, currency)}.
              </p>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Contact</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 text-sm">
              <div>
                <div className="font-medium">{quote.contactName}</div>
                <a
                  href={`mailto:${quote.contactEmail}`}
                  className="text-muted-foreground underline-offset-4 hover:underline"
                >
                  {quote.contactEmail}
                </a>
              </div>
              <Separator />
              <div>
                <p className="mb-1 font-medium">Message</p>
                <p className="whitespace-pre-wrap text-muted-foreground">
                  {quote.message || 'No message.'}
                </p>
              </div>
            </CardContent>
          </Card>

          {quote.adminNote && (
            <Card>
              <CardHeader>
                <CardTitle>Internal note</CardTitle>
              </CardHeader>
              <CardContent className="text-sm whitespace-pre-wrap text-muted-foreground">
                {quote.adminNote}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Activity</CardTitle>
            </CardHeader>
            <CardContent>
              <ol
                className="flex flex-col gap-3 text-sm"
                data-testid="quote-activity"
              >
                {events.map((event) => (
                  <li key={event.id} className="flex flex-col">
                    <span className="font-medium">
                      {QUOTE_EVENT_LABELS[event.type]}
                    </span>
                    {event.detail && (
                      <span className="text-muted-foreground">
                        {event.detail}
                      </span>
                    )}
                    <span className="text-muted-foreground">
                      {formatDate(event.createdAt, { month: 'short' })}
                    </span>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>

          {showLink && (
            <Card>
              <CardHeader>
                <CardTitle>Client link</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm">
                {quote.validUntil && (
                  <p className="text-muted-foreground">
                    Valid until {formatDate(`${quote.validUntil}T00:00:00`)}
                  </p>
                )}
                <Button
                  variant="outline"
                  className="self-start"
                  nativeButton={false}
                  render={
                    <a
                      href={`/q/${quote.publicToken}`}
                      target="_blank"
                      rel="noreferrer"
                    />
                  }
                >
                  <ExternalLinkIcon />
                  Open public quote
                </Button>
              </CardContent>
            </Card>
          )}

          {canInvoice && breakdown && (
            <Card>
              <CardHeader>
                <CardTitle>Advance payment</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm">
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={advance}
                    onCheckedChange={(checked) => setAdvance(checked === true)}
                  />
                  Ask for an advance before starting
                </label>
                {advance && (
                  <div className="flex flex-col gap-1">
                    <label htmlFor="advance-percent" className="font-medium">
                      Advance (% of the total)
                    </label>
                    <Input
                      id="advance-percent"
                      inputMode="numeric"
                      value={advancePercent}
                      aria-invalid={!advanceValid}
                      onChange={(e) => setAdvancePercent(e.target.value)}
                    />
                    {!advanceValid && (
                      <p className="text-destructive">
                        Enter a whole number from {MIN_ADVANCE_PERCENT} to{' '}
                        {MAX_ADVANCE_PERCENT}.
                      </p>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
      {quoteDocument && <PrintPortal>{quoteDocument}</PrintPortal>}
      {dialog}
    </div>
  )
}
