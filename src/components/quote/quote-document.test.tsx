import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { QuoteDocument } from './quote-document'
import { buildQuoteBreakdown, quoteSections } from '#/lib/quotes'
import type { QuoteSections } from '#/lib/quotes'

const item = (
  name: string,
  unitPrice: number,
  extra: Partial<Parameters<typeof buildQuoteBreakdown>[0][number]> = {},
) => ({
  name,
  details: `${name} details`,
  quantity: 1,
  unitPrice,
  taxable: false,
  billing: 'one_time' as const,
  optional: false,
  ...extra,
})

const breakdown = buildQuoteBreakdown(
  [
    item('Home page', 4_500_000),
    item('Menu page', 1_800_000),
    item('Hosting', 350_000, { billing: 'monthly', optional: true }),
    item('Domain', 600_000, { billing: 'yearly', optional: true }),
    item('Support plan', 200_000, { billing: 'monthly' }),
  ],
  0,
  0,
)

const business = {
  name: 'A++ Studio',
  email: 'hi@example.com',
  phone: '+94 77 123 4567',
  address: '1 Galle Road\nColombo',
  signerName: 'Sam Perera',
  logoKey: 'logo/abc.png',
}

const quote = {
  number: 'Q-2026-0001',
  clientName: 'Nimal',
  clientEmail: 'nimal@example.com',
  clientCompany: 'Spice Garden',
  projectTitle: 'Restaurant website',
  projectSubtitle: 'aplusplus.com',
  intro: 'A new restaurant website.',
  terms: 'All prices are in LKR.\n\nPayment is due in 14 days.',
  date: '2026-12-09',
  validUntil: '2026-12-31',
  taxRateBps: 0,
  currency: 'LKR',
  display: null,
}

const render = (sections: QuoteSections, overrides = {}) =>
  renderToStaticMarkup(
    <QuoteDocument
      business={business}
      quote={{ ...quote, ...overrides }}
      sections={sections}
      breakdown={breakdown}
    />,
  )

const allOff = Object.fromEntries(
  Object.keys(quoteSections(null)).map((key) => [key, false]),
) as QuoteSections

describe('QuoteDocument', () => {
  it('shows every part with the default toggles on', () => {
    const html = render(
      quoteSections({ businessAddress: true, clientEmail: true }),
    )
    for (const text of [
      'A++ Studio',
      'hi@example.com · +94 77 123 4567',
      'Colombo',
      '#Q-2026-0001',
      'Spice Garden',
      'nimal@example.com',
      'Restaurant website',
      'aplusplus.com',
      '9 December 2026',
      '31 December 2026',
      'A new restaurant website.',
      'Project cost',
      'Recurring charges',
      'Optional extras',
      'Home page details',
      'Tax (0%)',
      'Terms',
      'Client signature and date',
      'Sam Perera, A++ Studio',
      '3,500.00 / month',
      '6,000.00 / year',
    ]) {
      expect(html, text).toContain(text)
    }
    expect(html).toContain('45,000.00')
  })

  it('shows item amounts without a currency code and totals with one', () => {
    const html = render(quoteSections(null))
    expect(html).toContain('>45,000.00<')
    expect(html).toMatch(/Subtotal<\/span><span>LKR\s?63,000\.00/)
  })

  it('leaves only the always-shown parts when every toggle is off', () => {
    const html = render(allOff)
    expect(html).toContain('Prepared for')
    expect(html).toContain('Project cost')
    expect(html).toContain('Recurring charges')
    expect(html).toContain('Total')
    for (const text of [
      'hi@example.com',
      '+94',
      'Colombo',
      'Spice Garden',
      'nimal@example.com',
      '>Project<',
      'Date',
      'Valid until',
      'A new restaurant website.',
      'details',
      'Tax',
      'Optional extras',
      'Terms',
      'Client signature',
      '<img',
    ]) {
      expect(html, text).not.toContain(text)
    }
    expect(html).not.toContain('<ul')
  })

  it('hides a part whose value is empty whatever its toggle says', () => {
    const html = render(quoteSections(null), {
      clientCompany: '',
      projectTitle: '',
      projectSubtitle: '',
      intro: '  ',
      terms: '\n ',
      validUntil: null,
      number: null,
    })
    for (const text of [
      '>Project<',
      'doc-intro',
      'Terms',
      'Valid until',
      '#Q',
    ]) {
      expect(html, text).not.toContain(text)
    }
  })

  it('shows the discount line only when the discount is above zero', () => {
    expect(render(quoteSections(null))).not.toContain('Discount')
    const discounted = renderToStaticMarkup(
      <QuoteDocument
        business={business}
        quote={quote}
        sections={quoteSections(null)}
        breakdown={buildQuoteBreakdown([item('Home page', 100_000)], 10_000, 0)}
      />,
    )
    expect(discounted).toContain('Discount')
  })

  it('draws a quote saved before details and optional lines existed', () => {
    const legacy = {
      ...breakdown,
      optional: undefined,
      lines: breakdown.lines.map((line) => {
        const legacyLine = { ...line }
        delete legacyLine.details
        return legacyLine
      }),
    }
    const html = renderToStaticMarkup(
      <QuoteDocument
        business={business}
        quote={quote}
        sections={quoteSections(null)}
        breakdown={legacy}
      />,
    )
    expect(html).not.toContain('Optional extras')
    expect(html).toContain('Home page')
  })

  it('writes one bullet per non-empty terms line', () => {
    const html = render(quoteSections(null))
    expect(html.match(/<li>/g)).toHaveLength(2)
  })
})
