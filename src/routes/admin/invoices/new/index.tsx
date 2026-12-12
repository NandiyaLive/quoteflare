import { createFileRoute } from '@tanstack/react-router'
import { getInvoiceFormContext } from '#/server/invoices-actions'
import { InvoiceEditor } from '../-components/invoice-editor'
import { adminHead } from '#/lib/page-title'

type NewInvoiceSearch = { clientId?: string }

export const Route = createFileRoute('/admin/invoices/new/')({
  head: () => adminHead('New invoice'),
  staticData: { breadcrumb: 'New invoice' },
  validateSearch: (search: Record<string, unknown>): NewInvoiceSearch =>
    typeof search.clientId === 'string' && search.clientId.length <= 64
      ? { clientId: search.clientId }
      : {},
  loader: () => getInvoiceFormContext(),
  component: function NewInvoicePage() {
    const { clientId } = Route.useSearch()
    return (
      <InvoiceEditor
        context={Route.useLoaderData()}
        invoice={null}
        initialClientId={clientId}
      />
    )
  },
})
