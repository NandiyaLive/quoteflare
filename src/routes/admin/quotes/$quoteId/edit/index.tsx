import {
  createFileRoute,
  Link,
  notFound,
  redirect,
  useNavigate,
} from '@tanstack/react-router'
import BackButton from '@/components/common/back-button'
import { displayOf } from '#/lib/currencies'
import { EDITABLE_QUOTE_STATUSES, toQuoteDocumentValues } from '#/lib/quotes'
import {
  getQuoteDetail,
  getQuoteEditorContext,
  saveQuoteEditAction,
} from '#/server/quote-actions'
import { QuoteEditor } from '../../-components/quote-editor'
import { adminHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/quotes/$quoteId/edit/')({
  staticData: { breadcrumb: 'Edit' },
  loader: async ({ params }) => {
    const [detail, context] = await Promise.all([
      getQuoteDetail({ data: params.quoteId }),
      getQuoteEditorContext(),
    ])
    if (!detail) throw notFound()
    const editable =
      !detail.invoice &&
      detail.quote.breakdown !== null &&
      (EDITABLE_QUOTE_STATUSES as readonly string[]).includes(
        detail.quote.status,
      )
    if (!editable) {
      throw redirect({
        to: '/admin/quotes/$quoteId',
        params: { quoteId: params.quoteId },
      })
    }
    return { ...detail, context }
  },
  head: ({ loaderData }) =>
    adminHead(`Edit ${loaderData?.quote.number ?? 'quote'}`),
  notFoundComponent: () => (
    <p className="text-muted-foreground">This quote does not exist.</p>
  ),
  component: EditQuotePage,
})

function EditQuotePage() {
  const { quote, fallbackTaxRateBps, context } = Route.useLoaderData()
  const navigate = useNavigate()
  const initial = toQuoteDocumentValues({
    ...quote,
    breakdown: quote.breakdown!,
  })

  return (
    <QuoteEditor
      context={context}
      initial={initial}
      quote={{
        number: quote.number,
        sentAt: quote.sentAt,
        validUntil: quote.validUntil,
        validUntilFixed: quote.validUntilFixed,
        taxRateBps: quote.taxRateBps ?? fallbackTaxRateBps,
        currency: quote.currency,
        display: displayOf(quote),
      }}
      header={{
        back: (
          <BackButton
            link={
              <Link
                to="/admin/quotes/$quoteId"
                params={{ quoteId: quote.id }}
              />
            }
          >
            Back to quote
          </BackButton>
        ),
        title: `Edit quote ${quote.number ?? ''}`.trim(),
        description:
          quote.status === 'sent'
            ? 'This quote is already sent. The client sees the changes on their link, so resend it afterwards.'
            : 'Change the quote before you send it.',
      }}
      submitLabel="Save quote"
      savedMessage="Quote saved."
      onSave={async (values) => {
        const result = await saveQuoteEditAction({
          data: { ...values, id: quote.id },
        })
        return result.ok ? { ok: true, id: quote.id } : result
      }}
      onSaved={() =>
        navigate({
          to: '/admin/quotes/$quoteId',
          params: { quoteId: quote.id },
        })
      }
    />
  )
}
