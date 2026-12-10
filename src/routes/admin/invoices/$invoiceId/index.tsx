import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { PrinterIcon } from 'lucide-react'
import {
  getInvoiceDetail,
  getInvoiceFormContext,
} from '#/server/invoices-actions'
import { InvoiceEditor } from '../-components/invoice-editor'
import BackButton from '@/components/common/back-button'
import PageHeader from '@/components/common/page-header'
import { PrintPortal, printPortal } from '@/components/common/print-portal'
import { InvoiceDocument } from '@/components/invoice/invoice-document'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { displayOf } from '#/lib/currencies'
import { advanceFor, INVOICE_EVENT_LABELS } from '#/lib/invoices'
import { TimelineCard } from '@/components/common/timeline-card'
import { DuplicateInvoiceButton } from '../-components/duplicate-invoice-button'
import { PaymentCard } from '../-components/payment-card'
import { AdvancePaymentCard } from '../-components/advance-payment-card'
import { PublicLinkCard } from '../-components/public-link-card'
import { InvoiceStatusActions } from '../-components/invoice-status-actions'
import { InvoiceStatusBadge } from '../-components/invoice-status-badge'

export const Route = createFileRoute('/admin/invoices/$invoiceId/')({
  staticData: { breadcrumb: 'Invoice' },
  loader: async ({ params }) => {
    const [invoice, context] = await Promise.all([
      getInvoiceDetail({ data: params.invoiceId }),
      getInvoiceFormContext(),
    ])
    if (!invoice) throw notFound()
    return { invoice, context, crumb: invoice.invoice.number }
  },
  notFoundComponent: () => (
    <p className="text-muted-foreground">This invoice does not exist.</p>
  ),
  component: InvoicePage,
})

function InvoicePage() {
  const { invoice: detail, context } = Route.useLoaderData()
  if (detail.invoice.status === 'draft') {
    // Keyed so a copy made from this draft opens with its own form state.
    return (
      <InvoiceEditor
        key={detail.invoice.id}
        context={context}
        invoice={detail}
      />
    )
  }
  const { invoice, client, items, totals, timeline } = detail
  const advance = advanceFor(
    totals.total,
    invoice.advanceBps,
    invoice.advancePaidAt,
  )
  const showAdvance =
    advance !== null && invoice.status !== 'paid' && invoice.status !== 'void'
  const paid = invoice.status === 'paid'

  const invoiceDocument = (
    <InvoiceDocument
      business={context.business}
      invoice={{ ...invoice, display: displayOf(invoice) }}
      client={client}
      items={items}
      totals={totals}
      advance={advance}
    />
  )

  return (
    <>
      <PageHeader
        back={
          <BackButton link={<Link to="/admin/invoices" />}>
            Back to invoices
          </BackButton>
        }
        title={invoice.number}
        description={
          <span className="inline-flex items-center gap-2">
            <InvoiceStatusBadge status={invoice.status} />
            <Link
              to="/admin/clients/$clientId"
              params={{ clientId: client.id }}
              className="underline-offset-4 hover:underline"
            >
              {client.name}
            </Link>
          </span>
        }
      >
        <Button variant="outline" onClick={() => printPortal(invoice.number)}>
          <PrinterIcon data-icon="inline-start" />
          Print
        </Button>
        <DuplicateInvoiceButton
          invoiceId={invoice.id}
          number={invoice.number}
        />
        <InvoiceStatusActions
          invoiceId={invoice.id}
          status={invoice.status}
          issueDate={invoice.issueDate}
        />
      </PageHeader>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
        <Card>
          <CardContent>
            <div data-testid="invoice-preview" className="overflow-x-auto">
              {invoiceDocument}
            </div>
          </CardContent>
        </Card>
        <div className="flex flex-col gap-6">
          {paid && (
            <PaymentCard
              paidOn={invoice.paidOn}
              method={invoice.paymentMethod}
              reference={invoice.paymentReference}
            />
          )}
          {showAdvance && (
            <AdvancePaymentCard
              invoiceId={invoice.id}
              status={invoice.status}
              currency={invoice.currency}
              advance={advance}
            />
          )}
          {invoice.publicToken && (
            <PublicLinkCard token={invoice.publicToken} />
          )}
          <TimelineCard
            title="Timeline"
            entries={timeline}
            eventLabels={INVOICE_EVENT_LABELS}
            testId="invoice-timeline"
          />
        </div>
      </div>
      <PrintPortal>{invoiceDocument}</PrintPortal>
    </>
  )
}
