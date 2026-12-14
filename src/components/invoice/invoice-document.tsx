import { amountIn, moneyIn } from '#/lib/currencies'
import type { DisplayCurrency } from '#/lib/currencies'
import { formatMinor } from '#/lib/decimal'
import { formatBps, formatLongDate } from '#/lib/format'
import { logoUrl } from '#/lib/settings'
import { amountDue } from '#/lib/invoices'
import type { InvoiceAdvance, InvoiceTotals } from '#/lib/invoices'
import type { InvoiceStatus } from '#/db/schema'

export type InvoiceDocumentBusiness = {
  name: string
  email: string
  phone: string
  address: string
  paymentInstructions: string
  bank: {
    name: string
    branch: string
    accountName: string
    accountNumber: string
    swiftCode: string
  }
  logoKey: string | null
}

export type InvoiceDocumentInvoice = {
  /** Null for a new draft, which gets its number when saved. */
  number: string | null
  status: InvoiceStatus
  issueDate: string
  dueDate: string
  currency: string
  display: DisplayCurrency | null
  taxRateBps: number
  notes: string
  paymentLink: string
  /** `YYYY-MM-DD`. Null for an unpaid invoice or one paid before the date was recorded. */
  paidOn: string | null
}

export type InvoiceDocumentClient = {
  name: string
  company: string
  email: string
  address: string
}

export type InvoiceDocumentItem = {
  description: string
  details: string
  quantity: number
  unitPrice: number
}

type InvoiceDocumentProps = {
  business: InvoiceDocumentBusiness
  invoice: InvoiceDocumentInvoice
  client: InvoiceDocumentClient
  items: InvoiceDocumentItem[]
  totals: InvoiceTotals
  advance: InvoiceAdvance | null
}

/** Takes plain props and fetches nothing, so the editor, public and admin pages draw the same thing. */
export function InvoiceDocument({
  business,
  invoice,
  client,
  items,
  totals,
  advance,
}: InvoiceDocumentProps) {
  const { currency, display, status } = invoice
  const money = moneyIn(currency, display)
  const amount = amountIn(currency, display)
  const paid = status === 'paid'
  const isVoid = status === 'void'

  const contact = [business.email, business.phone].filter(Boolean)
  const address = business.address.trim()
  const clientAddress = client.address.trim()
  const notes = invoice.notes.trim()
  const instructions = business.paymentInstructions.trim()
  const paymentLink = !paid && invoice.paymentLink.trim()
  const bankRows = (
    [
      ['Bank', business.bank.name],
      ['Branch', business.bank.branch],
      ['Account name', business.bank.accountName],
      ['Account number', business.bank.accountNumber],
      ['SWIFT code', business.bank.swiftCode],
    ] as const
  ).filter(([, value]) => value.trim())
  const showPayment =
    !isVoid && Boolean(paymentLink || instructions || bankRows.length)
  const due =
    advance && !paid && !isVoid
      ? amountDue(totals.total, advance.bps, advance.paidAt)
      : null

  return (
    <div data-doc="invoice" data-testid="invoice-document">
      <header className="doc-header">
        <div className="doc-from">
          {business.logoKey && (
            <img
              src={logoUrl(business.logoKey)}
              alt={business.name}
              className="doc-logo"
            />
          )}
          {business.name && <strong>{business.name}</strong>}
          {contact.length > 0 && <span>{contact.join(' · ')}</span>}
          {address && <span className="doc-address">{address}</span>}
        </div>
        <div className="doc-title">
          <h1>Invoice</h1>
          {invoice.number && <p className="doc-mono">#{invoice.number}</p>}
        </div>
      </header>

      <section className="doc-meta">
        <div>
          <h3>Billed to</h3>
          <p>
            {client.name}
            {client.company && (
              <>
                <br />
                {client.company}
              </>
            )}
            {client.email && (
              <>
                <br />
                {client.email}
              </>
            )}
            {clientAddress && (
              <>
                <br />
                <span className="doc-address">{clientAddress}</span>
              </>
            )}
          </p>
        </div>
        <div>
          <h3>Issue date</h3>
          <p>{formatLongDate(invoice.issueDate)}</p>
          <h3 className="doc-gap">Due date</h3>
          <p>{formatLongDate(invoice.dueDate)}</p>
        </div>
      </section>

      <h2>Items</h2>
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
          {items.map((item, index) => (
            <tr key={index}>
              <td className="doc-item">
                <strong>{item.description}</strong>
                {item.details.trim() && <span>{item.details.trim()}</span>}
                {item.quantity !== 1 && (
                  <span className="doc-calc">
                    {item.quantity} × {amount(item.unitPrice)}
                  </span>
                )}
              </td>
              <td className="doc-num doc-hide-sm">{item.quantity}</td>
              <td className="doc-num doc-hide-sm">{amount(item.unitPrice)}</td>
              <td className="doc-num">
                {amount(item.quantity * item.unitPrice)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="doc-totals">
        <div>
          <span>Subtotal</span>
          <span>{money(totals.subtotal)}</span>
        </div>
        {totals.discountAmount > 0 && (
          <div>
            <span>Discount</span>
            <span>-{money(totals.discountAmount)}</span>
          </div>
        )}
        {(invoice.taxRateBps > 0 || totals.taxAmount > 0) && (
          <div>
            <span>Tax ({formatBps(invoice.taxRateBps)}%)</span>
            <span>{money(totals.taxAmount)}</span>
          </div>
        )}
        <div className="doc-grand">
          <span>Total</span>
          <span>{money(totals.total)}</span>
        </div>
        {advance && (
          <div>
            <span>
              Advance ({formatBps(advance.bps)}%)
              {advance.paidAt ? ', paid' : ''}
            </span>
            <span>{money(advance.advanceAmount)}</span>
          </div>
        )}
        {due !== null && (
          <div className="doc-due">
            <span>Amount due</span>
            <span>{money(due)}</span>
          </div>
        )}
        {paid && (
          <p className="doc-status" data-status="paid">
            {invoice.paidOn
              ? `Paid on ${formatLongDate(invoice.paidOn)}`
              : 'Paid'}
          </p>
        )}
        {isVoid && (
          <p className="doc-status" data-status="void">
            Void
          </p>
        )}
        {display && (
          <p className="doc-note">
            Shown in {display.currency} at 1 {currency} = {display.rate}{' '}
            {display.currency}. The invoice total is{' '}
            {formatMinor(totals.total, currency)}.
          </p>
        )}
      </div>

      {showPayment && (
        <section className="doc-section">
          <h2>How to pay</h2>
          {paymentLink && (
            <div>
              <a
                className="doc-pay"
                href={paymentLink}
                target="_blank"
                rel="noopener noreferrer"
              >
                Pay online
              </a>
            </div>
          )}
          {instructions && <p>{instructions}</p>}
          {bankRows.length > 0 && (
            <dl className="doc-bank">
              {bankRows.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      {notes && (
        <section className="doc-section">
          <h2>Notes</h2>
          <p>{notes}</p>
        </section>
      )}
    </div>
  )
}
