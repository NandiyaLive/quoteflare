import {
  createFileRoute,
  Link,
  notFound,
  useRouter,
} from '@tanstack/react-router'
import { useState } from 'react'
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
import { QUOTE_STATUS_LABELS } from '#/lib/quotes'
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

  const respond = async (response: 'accepted' | 'declined') => {
    setBusy(true)
    try {
      const result = await callAction(
        () =>
          respondToQuoteAction({
            data: { token, response, version: quote.version },
          }),
        'Could not send your answer. Try again.',
      )
      if (!result) return
      if (!result.ok) toast.error(result.error)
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
              {money(quote.total)}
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
                  You are{' '}
                  {confirming === 'declined' ? 'declining' : 'accepting'} quote{' '}
                  {quote.number ?? ''} for {money(quote.total)}. You cannot undo
                  this.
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
