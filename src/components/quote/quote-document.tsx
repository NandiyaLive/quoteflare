import { amountIn, moneyIn } from '#/lib/currencies'
import type { DisplayCurrency } from '#/lib/currencies'
import { formatMinor } from '#/lib/decimal'
import { formatBps, formatLongDate } from '#/lib/format'
import { logoUrl } from '#/lib/settings'
import type { PricedLine, PricingBreakdown } from '#/lib/pricing'
import type { QuoteSections } from '#/lib/quotes'

export type QuoteDocumentBusiness = {
  name: string
  email: string
  phone: string
  address: string
  signerName: string
  logoKey: string | null
}

export type QuoteDocumentQuote = {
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

/** The client ticking optional extras on a sent quote. */
export type QuoteExtrasChoice = {
  chosen: ReadonlySet<string>
  onToggle: (serviceId: string, chosen: boolean) => void
  /** The breakdown with the chosen extras priced in, from `applyChosenExtras`. */
  totals: PricingBreakdown
}

type QuoteDocumentProps = {
  business: QuoteDocumentBusiness
  quote: QuoteDocumentQuote
  sections: QuoteSections
  breakdown: PricingBreakdown
  /** The calculator prints its estimate in the quote layout. */
  title?: 'Quote' | 'Estimate'
  /** Given, the optional extras get checkboxes and the totals include the ticked ones. */
  extras?: QuoteExtrasChoice
  /** The client accepted, so the extras still optional are ones they didn't choose. */
  accepted?: boolean
}

const SUFFIXES: Record<PricedLine['billing'], string> = {
  one_time: '',
  weekly: '/ week',
  monthly: '/ month',
  quarterly: '/ quarter',
  yearly: '/ year',
}

function ItemName({
  line,
  showDetails,
  amount,
  calc,
  pick,
}: {
  line: PricedLine
  showDetails: boolean
  amount: (minor: number) => string
  /** Quantity and unit price, shown under the name where the columns are hidden. Left out for a quantity of 1. */
  calc?: string
  /** A checkbox for an optional extra the client may tick. */
  pick?: { checked: boolean; onChange: (checked: boolean) => void }
}) {
  const content = (
    <>
      <strong>{line.name}</strong>
      {line.extra && <span className="doc-tag">Optional extra</span>}
      {showDetails && line.details && <span>{line.details}</span>}
      {line.options.map((option) => (
        <span key={option.optionId}>
          {option.name}: {amount(option.amount)}
        </span>
      ))}
      {calc && <span className="doc-calc">{calc}</span>}
    </>
  )
  return (
    <td className="doc-item">
      {pick ? (
        <label className="doc-pick">
          <input
            type="checkbox"
            checked={pick.checked}
            onChange={(event) => pick.onChange(event.target.checked)}
          />
          <span className="doc-pick-body">{content}</span>
        </label>
      ) : (
        content
      )}
    </td>
  )
}

/** Takes plain props and fetches nothing, so the editor, public and admin pages draw the same thing. */
export function QuoteDocument({
  business,
  quote,
  sections,
  breakdown,
  title = 'Quote',
  extras,
  accepted = false,
}: QuoteDocumentProps) {
  const { currency, display } = quote
  const money = moneyIn(currency, display)
  const amount = amountIn(currency, display)
  const optional = breakdown.optional ?? []
  // Ticked extras change every total, but the subtotal row keeps the quoted
  // items so the extras get a row of their own.
  const totals = extras?.totals ?? breakdown
  const extrasAmount = totals.subtotal - breakdown.subtotal
  const extrasCount = totals.lines.length - breakdown.lines.length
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
  const logoKey = sections.logo ? business.logoKey : null
  const clientCompany = sections.clientCompany && quote.clientCompany
  const clientEmail = sections.clientEmail && quote.clientEmail
  const showProject =
    sections.project && (quote.projectTitle || quote.projectSubtitle)
  const date = sections.date && formatLongDate(quote.date)
  const validUntil = sections.validUntil && formatLongDate(quote.validUntil)
  const signer = [business.signerName, business.name].filter(Boolean).join(', ')

  return (
    <div data-doc={title.toLowerCase()}>
      <header className="doc-header">
        <div className="doc-from">
          {logoKey && (
            <img
              src={logoUrl(logoKey)}
              alt={business.name}
              className="doc-logo"
            />
          )}
          {business.name && <strong>{business.name}</strong>}
          {contact.length > 0 && <span>{contact.join(' · ')}</span>}
          {address && <span className="doc-address">{address}</span>}
        </div>
        <div className="doc-title">
          <h1>{title}</h1>
          {quote.number && <p className="doc-mono">#{quote.number}</p>}
        </div>
      </header>

      <section className="doc-meta">
        {/* A visitor may print an estimate without typing a name. */}
        {(title === 'Quote' || quote.clientName) && (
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
        )}
        {showProject && (
          <div>
            <h3>Project</h3>
            <p>
              {quote.projectTitle}
              {quote.projectTitle && quote.projectSubtitle && <br />}
              {quote.projectSubtitle && (
                <span className="doc-mono">{quote.projectSubtitle}</span>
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
                <h3 className={date ? 'doc-gap' : undefined}>Valid until</h3>
                <p>{validUntil}</p>
              </>
            )}
          </div>
        )}
      </section>

      {sections.intro && quote.intro.trim() && (
        <p className="doc-intro">{quote.intro.trim()}</p>
      )}

      <h2>Project cost</h2>
      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th className="doc-num doc-hide-sm">Qty</th>
            <th className="doc-num doc-hide-sm">Unit price</th>
            <th className="doc-num">Amount</th>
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
              <td className="doc-num doc-hide-sm">{line.quantity}</td>
              <td className="doc-num doc-hide-sm">{amount(line.unitPrice)}</td>
              <td className="doc-num">{amount(line.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="doc-totals">
        <div>
          <span>Subtotal</span>
          <span>{money(breakdown.subtotal)}</span>
        </div>
        {extrasCount > 0 && (
          <div>
            <span>Optional extras ({extrasCount})</span>
            <span>{money(extrasAmount)}</span>
          </div>
        )}
        {totals.discountAmount > 0 && (
          <div>
            <span>Discount</span>
            <span>-{money(totals.discountAmount)}</span>
          </div>
        )}
        {sections.tax && (
          <div>
            <span>Tax ({formatBps(quote.taxRateBps)}%)</span>
            <span>{money(totals.taxAmount)}</span>
          </div>
        )}
        <div className="doc-grand">
          <span>Total</span>
          <span>{money(totals.total)}</span>
        </div>
        {display && (
          <p className="doc-note">
            Shown in {display.currency} at 1 {currency} = {display.rate}{' '}
            {display.currency}. The {title.toLowerCase()} total is{' '}
            {formatMinor(totals.total, currency)}.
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
            extras={extras}
          />
          <p className="doc-note">
            {extras ? (
              <>
                <span data-print-hide>
                  Tick the extras you want and the total above includes them.
                  Your choice is sent when you accept the quote.
                </span>
                {/* Paper can't send a choice, so a printed copy says what the ticks mean. */}
                <span className="doc-print-only">
                  The ticked extras are included in the total above. They are
                  added to the quote only when you accept it online.
                </span>
              </>
            ) : accepted ? (
              'These extras were not chosen when the quote was accepted, so they are not in the total above.'
            ) : (
              "Optional extras are not included in the total above. Let us know which ones you'd like to add."
            )}
          </p>
        </>
      )}

      {sections.terms && terms.length > 0 && (
        <section className="doc-terms">
          <h2>Terms</h2>
          <ul>
            {terms.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </section>
      )}

      {sections.signature && (
        <section className="doc-accept">
          <div>Client signature and date</div>
          {signer && <div>{signer}</div>}
        </section>
      )}
    </div>
  )
}

function PriceTable({
  lines,
  showDetails,
  amount,
  extras,
}: {
  lines: PricedLine[]
  showDetails: boolean
  amount: (minor: number) => string
  extras?: QuoteExtrasChoice
}) {
  return (
    <table>
      <thead>
        <tr>
          <th>Item</th>
          <th className="doc-num">Price</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => (
          <tr key={line.serviceId}>
            <ItemName
              line={line}
              showDetails={showDetails}
              amount={amount}
              pick={
                extras && {
                  checked: extras.chosen.has(line.serviceId),
                  onChange: (checked) =>
                    extras.onToggle(line.serviceId, checked),
                }
              }
            />
            <td className="doc-num">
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
