import { QuoteDocument } from '@/components/quote/quote-document'
import type { QuoteDocumentBusiness } from '@/components/quote/quote-document'
import { displayOf } from '#/lib/currencies'
import { todayIso } from '#/lib/invoices'
import type { PricingBreakdown } from '#/lib/pricing'
import { quoteSections } from '#/lib/quotes'

type StoredQuote = {
  number: string | null
  contactName: string
  contactEmail: string
  contactCompany: string
  projectTitle: string
  projectSubtitle: string
  intro: string
  terms: string
  sentAt: string | null
  validUntil: string | null
  taxRateBps: number | null
  currency: string
  displayCurrency: string | null
  displayRate: number | null
  sections: Partial<Record<string, unknown>> | null
  breakdown: PricingBreakdown
}

/** A stored quote as the client sees it. An unsent quote shows today's date. */
export function StoredQuoteDocument({
  quote,
  business,
  fallbackTaxRateBps,
}: {
  quote: StoredQuote
  business: QuoteDocumentBusiness
  /** The rate for quotes saved before the rate was stored. */
  fallbackTaxRateBps: number
}) {
  return (
    <QuoteDocument
      business={business}
      quote={{
        number: quote.number,
        clientName: quote.contactName,
        clientEmail: quote.contactEmail,
        clientCompany: quote.contactCompany,
        projectTitle: quote.projectTitle,
        projectSubtitle: quote.projectSubtitle,
        intro: quote.intro,
        terms: quote.terms,
        date: quote.sentAt ?? todayIso(),
        validUntil: quote.validUntil,
        taxRateBps: quote.taxRateBps ?? fallbackTaxRateBps,
        currency: quote.currency,
        display: displayOf(quote),
      }}
      sections={quoteSections(quote.sections)}
      breakdown={quote.breakdown}
    />
  )
}
