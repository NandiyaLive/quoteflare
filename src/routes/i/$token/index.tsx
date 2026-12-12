import { createFileRoute, notFound } from '@tanstack/react-router'
import { PrinterIcon } from 'lucide-react'
import { moneyIn } from '#/lib/currencies'
import { amountDue, invoiceNotice } from '#/lib/invoices'
import { getPublicInvoiceAction } from '#/server/invoices-actions'
import { Button } from '@/components/ui/button'
import { DocumentBar } from '@/components/common/document-bar'
import { PrintPortal, printPortal } from '@/components/common/print-portal'
import { InvoiceDocument } from '@/components/invoice/invoice-document'
import { useViewBeacon } from '@/hooks/use-view-beacon'
import { cn } from '@/lib/utils'
import { pageTitle } from '#/lib/page-title'

export const Route = createFileRoute('/i/$token/')({
  loader: async ({ params }) => {
    const invoice = await getPublicInvoiceAction({ data: params.token })
    if (!invoice) throw notFound()
    return invoice
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: pageTitle(
          loaderData?.invoice.number ?? 'Invoice',
          loaderData?.business.name ?? '',
        ),
      },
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
  const { invoice, client, business, items, totals, advance, today } =
    Route.useLoaderData()
  useViewBeacon('invoice', token)
  const owed = invoice.status === 'sent' || invoice.status === 'overdue'
  const paymentLink = owed ? invoice.paymentLink.trim() : ''
  const notice = invoiceNotice(invoice, today)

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
      <DocumentBar stickOnPhones>
        <div className="flex flex-col">
          <p
            className={cn(
              'text-sm font-medium',
              notice.startsWith('Overdue') && 'text-destructive',
            )}
          >
            {notice}
          </p>
          {owed && (
            <p className="text-sm text-muted-foreground">
              Amount due{' '}
              <span className="text-lg font-semibold text-foreground">
                {moneyIn(
                  invoice.currency,
                  invoice.display,
                )(
                  amountDue(
                    totals.total,
                    advance?.bps ?? null,
                    advance?.paidAt ?? null,
                  ),
                )}
              </span>
            </p>
          )}
        </div>
        <div className="flex gap-2 max-sm:w-full">
          {paymentLink && (
            <Button
              size="lg"
              className="max-sm:flex-1"
              nativeButton={false}
              render={
                <a
                  href={paymentLink}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              Pay online
            </Button>
          )}
          <Button
            variant="outline"
            size="lg"
            className={cn(!paymentLink && 'max-sm:flex-1')}
            onClick={() => printPortal(invoice.number)}
          >
            <PrinterIcon data-icon="inline-start" />
            Download PDF
          </Button>
        </div>
      </DocumentBar>
      {invoiceDocument}
      <PrintPortal>{invoiceDocument}</PrintPortal>
    </main>
  )
}
