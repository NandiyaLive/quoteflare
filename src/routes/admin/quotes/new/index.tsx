import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import BackButton from '@/components/common/back-button'
import {
  createQuoteAction,
  getQuoteEditorContext,
} from '#/server/quote-actions'
import { newQuoteValues, QuoteEditor } from '../-components/quote-editor'
import { adminHead } from '#/lib/page-title'

type NewQuoteSearch = { clientId?: string; leadId?: string }

const idParam = (value: unknown) =>
  typeof value === 'string' && value.length > 0 && value.length <= 64
    ? value
    : undefined

export const Route = createFileRoute('/admin/quotes/new/')({
  head: () => adminHead('New quote'),
  staticData: { breadcrumb: 'New quote' },
  validateSearch: (search: Record<string, unknown>): NewQuoteSearch => {
    const clientId = idParam(search.clientId)
    const leadId = idParam(search.leadId)
    return { ...(clientId && { clientId }), ...(leadId && { leadId }) }
  },
  loader: () => getQuoteEditorContext(),
  component: NewQuotePage,
})

function NewQuotePage() {
  const context = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const leadClient = context.clients.find((c) => c.id === search.clientId)

  return (
    <QuoteEditor
      context={context}
      initial={newQuoteValues(
        context,
        leadClient && {
          name: leadClient.name,
          email: leadClient.email,
          company: leadClient.company ?? '',
        },
      )}
      clientId={leadClient?.id}
      quote={null}
      header={{
        back: (
          <BackButton link={<Link to="/admin/quotes" />}>
            Back to quotes
          </BackButton>
        ),
        title: 'New quote',
        description:
          'Write a quote for a client who did not use the calculator. You send it from the next page.',
      }}
      submitLabel="Create quote"
      savedMessage="Quote created."
      onSave={(values) =>
        createQuoteAction({ data: { ...values, leadId: search.leadId } })
      }
      onSaved={(id) =>
        navigate({ to: '/admin/quotes/$quoteId', params: { quoteId: id } })
      }
    />
  )
}
