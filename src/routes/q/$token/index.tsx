import {
  createFileRoute,
  Link,
  notFound,
  useRouter,
} from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { PrinterIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DocumentBar } from '@/components/common/document-bar'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { QuoteDocument } from '@/components/quote/quote-document'
import { moneyIn } from '#/lib/currencies'
import { callAction } from '#/lib/action-errors'
import { applyChosenExtras, QUOTE_STATUS_LABELS } from '#/lib/quotes'
import {
  getPublicQuoteAction,
  respondToQuoteAction,
} from '#/server/quote-actions'
import { useViewBeacon } from '@/hooks/use-view-beacon'
import { cn } from '@/lib/utils'
import { printNamed } from '@/components/common/print-portal'
import { pageTitle } from '#/lib/page-title'

export const Route = createFileRoute('/q/$token/')({
  loader: async ({ params }) => {
    const quote = await getPublicQuoteAction({ data: params.token })
    if (!quote) throw notFound()
    return quote
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: pageTitle(
          loaderData?.quote.number || 'Quote',
          loaderData?.business.name ?? '',
        ),
      },
      { name: 'robots', content: 'noindex, nofollow' },
    ],
  }),
  notFoundComponent: () => (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-xl font-semibold">Quote not found</h1>
      <p className="text-muted-foreground">
        This link is not valid. Check it with the sender.
      </p>
    </main>
  ),
  component: PublicQuotePage,
})

function PublicQuotePage() {
  const { token } = Route.useParams()
  const { quote, contactName, breakdown, business, invoiceToken } =
    Route.useLoaderData()
  const router = useRouter()
  useViewBeacon('quote', token)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState<'accepted' | 'declined' | null>(
    null,
  )
  const { currency, display } = quote
  const money = moneyIn(currency, display)

  // The ticked extras stay on this page until the client accepts.
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set())
  const extrasRate = quote.status === 'sent' ? quote.extrasTaxRateBps : null
  const optional = breakdown.optional ?? []
  // In offer order, and only extras the quote still has.
  const chosenIds = optional
    .filter((line) => chosen.has(line.serviceId))
    .map((line) => line.serviceId)
  const chosenKey = chosenIds.join(',')
  const totals = useMemo(
    () =>
      extrasRate === null
        ? breakdown
        : (applyChosenExtras(
            breakdown,
            chosenKey ? chosenKey.split(',') : [],
            extrasRate,
          ) ?? breakdown),
    [breakdown, chosenKey, extrasRate],
  )
  const extras =
    extrasRate === null
      ? undefined
      : {
          chosen,
          totals,
          onToggle: (serviceId: string, on: boolean) =>
            setChosen((current) => {
              const next = new Set(current)
              if (on) next.add(serviceId)
              else next.delete(serviceId)
              return next
            }),
        }
  const total = chosenIds.length > 0 ? totals.total : quote.total
  const extrasCount = chosenIds.length

  const respond = async (response: 'accepted' | 'declined') => {
    setBusy(true)
    try {
      const result = await callAction(
        () =>
          respondToQuoteAction({
            data:
              response === 'accepted'
                ? {
                    token,
                    response,
                    version: quote.version,
                    optionalIds: chosenIds,
                  }
                : { token, response, version: quote.version },
          }),
        'Could not send your answer. Try again.',
      )
      if (!result) return
      if (!result.ok) {
        toast.error(result.error)
        // The extras may have changed with the quote.
        if (result.changed) setChosen(new Set())
      }
      // Loads the answer, or the updated quote when it changed.
      await router.invalidate()
    } finally {
      setBusy(false)
      setConfirming(null)
    }
  }

  const answer = {
    accepted: 'You accepted this quote. We will be in touch about next steps.',
    declined: 'You declined this quote.',
    expired: 'This quote has expired. Contact us for a new one.',
    converted: 'This quote has been turned into an invoice.',
  } as const

  return (
    <main data-doc-page data-print-root className="flex flex-col gap-4">
      <DocumentBar stickOnPhones={quote.status === 'sent'}>
        {quote.status === 'sent' ? (
          <p className="text-sm text-muted-foreground">
            Total{' '}
            <span className="text-lg font-semibold text-foreground">
              {money(total)}
            </span>
          </p>
        ) : (
          <Badge variant="outline">{QUOTE_STATUS_LABELS[quote.status]}</Badge>
        )}
        <div
          className={cn(
            'flex flex-wrap gap-2',
            quote.status === 'sent' && 'max-sm:w-full',
          )}
        >
          {quote.status === 'sent' && (
            <>
              <Button
                size="lg"
                className="max-sm:flex-1"
                disabled={busy}
                onClick={() => setConfirming('accepted')}
              >
                Accept
              </Button>
              <Button
                variant="outline"
                size="lg"
                disabled={busy}
                onClick={() => setConfirming('declined')}
              >
                Decline
              </Button>
            </>
          )}
          {invoiceToken && (
            <Button
              size="lg"
              nativeButton={false}
              render={<Link to="/i/$token" params={{ token: invoiceToken }} />}
            >
              View invoice
            </Button>
          )}
          <Button
            variant="outline"
            size="lg"
            onClick={() => printNamed(quote.number || 'Quote')}
          >
            <PrinterIcon data-icon="inline-start" />
            Download PDF
          </Button>
        </div>
      </DocumentBar>

      <QuoteDocument
        business={business}
        quote={{
          number: quote.number,
          clientName: contactName,
          clientEmail: quote.clientEmail,
          clientCompany: quote.clientCompany,
          projectTitle: quote.projectTitle,
          projectSubtitle: quote.projectSubtitle,
          intro: quote.intro,
          terms: quote.terms,
          date: quote.date,
          validUntil: quote.validUntil,
          taxRateBps: quote.taxRateBps,
          currency,
          display,
        }}
        sections={quote.sections}
        breakdown={breakdown}
        extras={extras}
      />

      {quote.status === 'sent' ? (
        <section
          data-print-hide
          className="mx-auto flex w-full max-w-205 flex-wrap gap-2 px-5.5 pb-4 sm:p-0"
        >
          <Button disabled={busy} onClick={() => setConfirming('accepted')}>
            Accept quote
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => setConfirming('declined')}
          >
            Decline
          </Button>
          <Dialog
            open={confirming !== null}
            onOpenChange={(open) => {
              if (!open) setConfirming(null)
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>
                  {confirming === 'declined'
                    ? 'Decline this quote?'
                    : 'Accept this quote?'}
                </DialogTitle>
                <DialogDescription>
                  {confirming === 'declined'
                    ? `You are declining quote ${quote.number ?? ''} for ${money(quote.total)}.`
                    : `You are accepting quote ${quote.number ?? ''} for ${money(total)}${
                        extrasCount > 0
                          ? `, including ${extrasCount} optional ${extrasCount === 1 ? 'extra' : 'extras'}`
                          : ''
                      }.`}{' '}
                  You cannot undo this.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setConfirming(null)}
                >
                  Cancel
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => confirming && void respond(confirming)}
                >
                  {confirming === 'declined' ? 'Decline quote' : 'Accept quote'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </section>
      ) : (
        <div
          data-print-hide
          className="mx-auto w-full max-w-205 px-5.5 pb-4 sm:p-0"
        >
          <Alert>
            <AlertTitle>{QUOTE_STATUS_LABELS[quote.status]}</AlertTitle>
            <AlertDescription>{answer[quote.status]}</AlertDescription>
          </Alert>
        </div>
      )}
    </main>
  )
}
