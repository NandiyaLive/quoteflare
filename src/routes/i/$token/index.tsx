import { createFileRoute, notFound } from '@tanstack/react-router'
import { PrinterIcon } from 'lucide-react'
import { getPublicInvoiceAction } from '#/server/invoices-actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PrintPortal, printPortal } from '@/components/common/print-portal'
import { InvoiceDocument } from '@/components/invoice/invoice-document'
import { INVOICE_STATUS_LABELS } from '#/lib/invoices'
import { useViewBeacon } from '@/hooks/use-view-beacon'

export const Route = createFileRoute('/i/$token/')({
  loader: async ({ params }) => {
    const invoice = await getPublicInvoiceAction({ data: params.token })
    if (!invoice) throw notFound()
    return invoice
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: loaderData?.invoice.number ?? 'Invoice' },
      { name: 'robots', content: 'noindex, nofollow' },
    ],
  }),
  notFoundComponent: () => (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-xl font-semibold">Invoice not found</h1>
      <p className="text-muted-foreground">
        This link is not valid. Check it with the sender.
      </p>
    </main>
  ),
  component: PublicInvoicePage,
})

function PublicInvoicePage() {
  const { token } = Route.useParams()
  const { invoice, client, business, items, totals, advance } =
    Route.useLoaderData()
  useViewBeacon('invoice', token)

  const invoiceDocument = (
    <InvoiceDocument
      business={business}
      invoice={invoice}
      client={client}
      items={items}
      totals={totals}
      advance={advance}
    />
  )

  return (
    <main data-doc-page data-print-root className="flex flex-col gap-4">
      <div
        data-print-hide
        className="mx-auto flex w-full max-w-205 flex-wrap items-center justify-between gap-2 px-5.5 pt-4 sm:p-0"
      >
        <Badge variant="outline">{INVOICE_STATUS_LABELS[invoice.status]}</Badge>
        <Button
          variant="outline"
          size="sm"
          onClick={() => printPortal(invoice.number)}
        >
          <PrinterIcon data-icon="inline-start" />
          Print
        </Button>
      </div>
      {invoiceDocument}
      <PrintPortal>{invoiceDocument}</PrintPortal>
    </main>
  )
}
