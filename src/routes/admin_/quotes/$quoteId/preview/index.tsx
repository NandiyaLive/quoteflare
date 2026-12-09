import { createFileRoute, Link, notFound } from '@tanstack/react-router'
import { ArrowLeftIcon, PrinterIcon } from 'lucide-react'
import { StoredQuoteDocument } from '@/components/quote/stored-quote-document'
import { Button } from '@/components/ui/button'
import { getQuoteDetail } from '#/server/quote-actions'

// The trailing underscore on `admin_` keeps this page out of the admin layout,
// so the sidebar and header are not on the page or in the printout. The server
// function still requires the admin.
export const Route = createFileRoute('/admin_/quotes/$quoteId/preview/')({
  loader: async ({ params }) => {
    const detail = await getQuoteDetail({ data: params.quoteId })
    if (!detail?.quote.breakdown) throw notFound()
    return detail
  },
  head: () => ({
    meta: [{ title: 'Quote preview' }, { name: 'robots', content: 'noindex' }],
  }),
  notFoundComponent: () => (
    <p className="p-6 text-muted-foreground">This quote cannot be previewed.</p>
  ),
  component: QuotePreviewPage,
})

function QuotePreviewPage() {
  const { quote, business, fallbackTaxRateBps } = Route.useLoaderData()
  const { quoteId } = Route.useParams()

  return (
    <main
      data-print-root
      className="flex min-h-screen flex-col gap-4 bg-background p-4 sm:p-10 print:min-h-0 print:bg-white print:p-0"
    >
      <div
        data-print-hide
        className="mx-auto flex w-full max-w-205 flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:p-0"
      >
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link to="/admin/quotes/$quoteId" params={{ quoteId }} />}
        >
          <ArrowLeftIcon data-icon="inline-start" />
          Back to quote
        </Button>
        <Button size="sm" onClick={() => window.print()}>
          <PrinterIcon data-icon="inline-start" />
          Print
        </Button>
      </div>
      <StoredQuoteDocument
        quote={{ ...quote, breakdown: quote.breakdown! }}
        business={business}
        fallbackTaxRateBps={fallbackTaxRateBps}
      />
    </main>
  )
}
