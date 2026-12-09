import { amountIn, moneyIn } from '#/lib/currencies'
import type { DisplayCurrency } from '#/lib/currencies'
import { formatMinor } from '#/lib/decimal'
import type { PricedLine, PricingBreakdown } from '#/lib/pricing'
import type { QuoteSections } from '#/lib/quotes'

export type QuoteDocumentBusiness = {
  name: string
  email: string
  phone: string
  address: string
  signerName: string
  hasLogo: boolean
}

export type QuoteDocumentQuote = {
  /** Null while the quote has no number yet. */
  number: string | null
  clientName: string
  clientEmail: string
  clientCompany: string
  projectTitle: string
  projectSubtitle: string
  intro: string
  terms: string
  /** `YYYY-MM-DD` or a timestamp. Callers pass today while the quote is unsent. */
  date: string | null
  validUntil: string | null
  taxRateBps: number
  currency: string
  display: DisplayCurrency | null
}

type QuoteDocumentProps = {
  business: QuoteDocumentBusiness
  quote: QuoteDocumentQuote
  sections: QuoteSections
  breakdown: PricingBreakdown
}

const SUFFIXES: Record<PricedLine['billing'], string> = {
  one_time: '',
  weekly: '/ week',
  monthly: '/ month',
  quarterly: '/ quarter',
  yearly: '/ year',
}

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

/** "9 December 2026", as the sample writes it. */
const longDate = (value: string | null) => {
  if (!value) return ''
  const date = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value,
  )
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date)
}

const percent = (bps: number) => String(Number((bps / 100).toFixed(2)))

function ItemName({
  line,
  showDetails,
  amount,
  calc,
}: {
  line: PricedLine
  showDetails: boolean
  amount: (minor: number) => string
  /** Quantity and unit price, shown under the name where the columns are hidden. Left out for a quantity of 1. */
  calc?: string
}) {
  return (
    <td className="qd-item">
      <strong>{line.name}</strong>
      {showDetails && line.details && <span>{line.details}</span>}
      {line.options.map((option) => (
        <span key={option.optionId}>
          {option.name}: {amount(option.amount)}
        </span>
      ))}
      {calc && <span className="qd-calc">{calc}</span>}
    </td>
  )
}

/**
 * A quote as the client sees it. It takes plain props and fetches nothing, so
 * the editor preview, the public page and the admin page draw the same thing.
 * The colours are fixed light, whatever the app theme.
 */
export function QuoteDocument({
  business,
  quote,
  sections,
  breakdown,
}: QuoteDocumentProps) {
  const { currency, display } = quote
  const money = moneyIn(currency, display)
  const amount = amountIn(currency, display)
  const optional = breakdown.optional ?? []
  const recurring = breakdown.recurring.lines
  const terms = quote.terms
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const contact = [
    sections.businessEmail && business.email,
    sections.businessPhone && business.phone,
  ].filter(Boolean)
  const address = sections.businessAddress && business.address.trim()
  const showLogo = sections.logo && business.hasLogo
  const clientCompany = sections.clientCompany && quote.clientCompany
  const clientEmail = sections.clientEmail && quote.clientEmail
  const showProject =
    sections.project && (quote.projectTitle || quote.projectSubtitle)
  const date = sections.date && longDate(quote.date)
  const validUntil = sections.validUntil && longDate(quote.validUntil)
  const signer = [business.signerName, business.name].filter(Boolean).join(', ')

  return (
    <div data-quote-doc>
      <header className="qd-header">
        <div className="qd-from">
          {showLogo && (
            <img src="/files/logo" alt={business.name} className="qd-logo" />
          )}
          {business.name && <strong>{business.name}</strong>}
          {contact.length > 0 && <span>{contact.join(' · ')}</span>}
          {address && <span className="qd-address">{address}</span>}
        </div>
        <div className="qd-title">
          <h1>Quote</h1>
          {quote.number && <p className="qd-mono">#{quote.number}</p>}
        </div>
      </header>

      <section className="qd-meta">
        <div>
          <h3>Prepared for</h3>
          <p>
            {quote.clientName}
            {clientCompany && (
              <>
                <br />
                {clientCompany}
              </>
            )}
            {clientEmail && (
              <>
                <br />
                {clientEmail}
              </>
            )}
          </p>
        </div>
        {showProject && (
          <div>
            <h3>Project</h3>
            <p>
              {quote.projectTitle}
              {quote.projectTitle && quote.projectSubtitle && <br />}
              {quote.projectSubtitle && (
                <span className="qd-mono">{quote.projectSubtitle}</span>
              )}
            </p>
          </div>
        )}
        {(date || validUntil) && (
          <div>
            {date && (
              <>
                <h3>Date</h3>
                <p>{date}</p>
              </>
            )}
            {validUntil && (
              <>
                <h3 className={date ? 'qd-gap' : undefined}>Valid until</h3>
                <p>{validUntil}</p>
              </>
            )}
          </div>
        )}
      </section>

      {sections.intro && quote.intro.trim() && (
        <p className="qd-intro">{quote.intro.trim()}</p>
      )}

      <h2>Project cost</h2>
      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th className="qd-num qd-hide-sm">Qty</th>
            <th className="qd-num qd-hide-sm">Unit price</th>
            <th className="qd-num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {breakdown.lines.map((line) => (
            <tr key={line.serviceId}>
              <ItemName
                line={line}
                showDetails={sections.itemDetails}
                amount={amount}
                calc={
                  line.quantity > 1
                    ? `${line.quantity} × ${amount(line.unitPrice)}`
                    : undefined
                }
              />
              <td className="qd-num qd-hide-sm">{line.quantity}</td>
              <td className="qd-num qd-hide-sm">{amount(line.unitPrice)}</td>
              <td className="qd-num">{amount(line.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="qd-totals">
        <div>
          <span>Subtotal</span>
          <span>{money(breakdown.subtotal)}</span>
        </div>
        {breakdown.discountAmount > 0 && (
          <div>
            <span>Discount</span>
            <span>-{money(breakdown.discountAmount)}</span>
          </div>
        )}
        {sections.tax && (
          <div>
            <span>Tax ({percent(quote.taxRateBps)}%)</span>
            <span>{money(breakdown.taxAmount)}</span>
          </div>
        )}
        <div className="qd-grand">
          <span>Total</span>
          <span>{money(breakdown.total)}</span>
        </div>
        {display && (
          <p className="qd-note">
            Shown in {display.currency} at 1 {currency} = {display.rate}{' '}
            {display.currency}. The quote total is{' '}
            {formatMinor(breakdown.total, currency)}.
          </p>
        )}
      </div>

      {recurring.length > 0 && (
        <>
          <h2>Recurring charges</h2>
          <PriceTable
            lines={recurring}
            showDetails={sections.itemDetails}
            amount={amount}
          />
        </>
      )}

      {sections.optionalExtras && optional.length > 0 && (
        <>
          <h2>Optional extras</h2>
          <PriceTable
            lines={optional}
            showDetails={sections.itemDetails}
            amount={amount}
          />
          <p className="qd-note">
            Optional extras are not included in the total above. Let us know
            which ones you&apos;d like to add.
          </p>
        </>
      )}

      {sections.terms && terms.length > 0 && (
        <section className="qd-terms">
          <h2>Terms</h2>
          <ul>
            {terms.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </section>
      )}

      {sections.signature && (
        <section className="qd-accept">
          <div>Client signature and date</div>
          {signer && <div>{signer}</div>}
        </section>
      )}
    </div>
  )
}

/** Name and price, for lines that bill on their own schedule or are optional. */
function PriceTable({
  lines,
  showDetails,
  amount,
}: {
  lines: PricedLine[]
  showDetails: boolean
  amount: (minor: number) => string
}) {
  return (
    <table>
      <thead>
        <tr>
          <th>Item</th>
          <th className="qd-num">Price</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => (
          <tr key={line.serviceId}>
            <ItemName line={line} showDetails={showDetails} amount={amount} />
            <td className="qd-num">
              {[
                line.quantity > 1
                  ? `${line.quantity} × ${amount(line.unitPrice)} =`
                  : '',
                amount(line.amount),
                SUFFIXES[line.billing],
              ]
                .filter(Boolean)
                .join(' ')}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
