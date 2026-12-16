import { QuoteDocument } from '@/components/quote/quote-document'
import type { QuoteDocumentBusiness } from '@/components/quote/quote-document'
import { displayOf } from '#/lib/currencies'
import { localToday } from '#/lib/leads'
import type { PricingBreakdown } from '#/lib/pricing'
import { ACCEPTED_QUOTE_STATUSES, quoteSections } from '#/lib/quotes'

type StoredQuote = {
  status: string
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

/** An unsent quote shows today's date. */
export function StoredQuoteDocument({
  quote,
  business,
  fallbackTaxRateBps,
  timeZone,
}: {
  quote: StoredQuote
  business: QuoteDocumentBusiness
  /** The rate for quotes saved before the rate was stored. */
  fallbackTaxRateBps: number
  /** The business time zone, which decides the day the quote is dated. */
  timeZone: string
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
        date: localToday(
          quote.sentAt ? new Date(quote.sentAt) : new Date(),
          timeZone,
        ),
        validUntil: quote.validUntil,
        taxRateBps: quote.taxRateBps ?? fallbackTaxRateBps,
        currency: quote.currency,
        display: displayOf(quote),
      }}
      sections={quoteSections(quote.sections)}
      breakdown={quote.breakdown}
      accepted={(ACCEPTED_QUOTE_STATUSES as readonly string[]).includes(
        quote.status,
      )}
    />
  )
}
