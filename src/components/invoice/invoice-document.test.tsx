import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { InvoiceDocument } from './invoice-document'
import type {
  InvoiceDocumentBusiness,
  InvoiceDocumentClient,
  InvoiceDocumentInvoice,
} from './invoice-document'
import { advanceFor, computeInvoiceTotals } from '#/lib/invoices'

const business: InvoiceDocumentBusiness = {
  name: 'A++ Studio',
  email: 'hi@example.com',
  phone: '+94 77 123 4567',
  address: '1 Galle Road\nColombo',
  paymentInstructions: 'Pay within 14 days.',
  bank: {
    name: 'Example Bank',
    branch: 'Colombo',
    accountName: 'A++ Studio',
    accountNumber: '0001234567',
    swiftCode: '',
  },
  logoKey: 'logo/abc.png',
}

const client: InvoiceDocumentClient = {
  name: 'Nimal',
  company: 'Spice Garden',
  email: 'nimal@example.com',
  address: '2 Main Street\nKandy',
}

const invoice: InvoiceDocumentInvoice = {
  number: 'INV-2026-0007',
  status: 'sent',
  issueDate: '2026-12-09',
  dueDate: '2026-12-23',
  currency: 'LKR',
  display: null,
  taxRateBps: 0,
  notes: 'Thank you for your business.',
  paymentLink: 'https://pay.example.com/inv-7',
  paidOn: null,
}

const items = [
  {
    description: 'Home page',
    details: 'Design and build',
    quantity: 1,
    unitPrice: 4_500_000,
  },
  { description: 'Menu page', details: '', quantity: 2, unitPrice: 900_000 },
]

const totals = computeInvoiceTotals(items, 0, 0)

const render = (
  overrides: Partial<InvoiceDocumentInvoice> = {},
  extra: {
    business?: InvoiceDocumentBusiness
    client?: InvoiceDocumentClient
    advance?: ReturnType<typeof advanceFor>
    taxRateBps?: number
  } = {},
) => {
  const merged = { ...invoice, ...overrides }
  return renderToStaticMarkup(
    <InvoiceDocument
      business={extra.business ?? business}
      invoice={merged}
      client={extra.client ?? client}
      items={items}
      totals={computeInvoiceTotals(items, merged.taxRateBps, 0)}
      advance={extra.advance ?? null}
    />,
  )
}

describe('InvoiceDocument', () => {
  it('shows every part of a sent invoice', () => {
    const html = render()
    for (const text of [
      'A++ Studio',
      'hi@example.com · +94 77 123 4567',
      '1 Galle Road\nColombo',
      '#INV-2026-0007',
      'Billed to',
      'Spice Garden',
      'nimal@example.com',
      '2 Main Street\nKandy',
      '9 December 2026',
      '23 December 2026',
      'Design and build',
      '2 × 9,000.00',
      'How to pay',
      'https://pay.example.com/inv-7',
      'Pay within 14 days.',
      'Account number',
      'Thank you for your business.',
    ]) {
      expect(html).toContain(text)
    }
    expect(html).toContain('src="/files/logo?v=logo%2Fabc.png"')
  })

  it('shows item amounts without a currency and totals with it', () => {
    const html = render()
    expect(html).toContain('<td class="doc-num">45,000.00</td>')
    expect(html).toMatch(/<span>Total<\/span><span>[^<]*LKR[^<]*63,000\.00/)
  })

  it('leaves out empty parts', () => {
    const html = render(
      { notes: '', paymentLink: '', taxRateBps: 0 },
      {
        business: {
          ...business,
          phone: '',
          address: '',
          paymentInstructions: '',
          bank: {
            name: '',
            branch: '',
            accountName: '',
            accountNumber: '',
            swiftCode: '',
          },
          logoKey: null,
        },
        client: { ...client, company: '', email: '', address: '' },
      },
    )
    for (const text of [
      'How to pay',
      'Notes',
      'Tax (',
      'Discount',
      'SWIFT code',
      '<img',
      'doc-address',
      ' · ',
      'Amount due',
      'doc-status',
    ]) {
      expect(html).not.toContain(text)
    }
  })

  it('shows tax when the invoice has a rate', () => {
    expect(render({ taxRateBps: 1250 })).toContain('Tax (12.5%)')
  })

  it('shows the paid date and hides the payment link on a paid invoice', () => {
    const html = render({ status: 'paid', paidOn: '2026-12-10' })
    expect(html).toContain('Paid on 10 December 2026')
    expect(html).not.toContain('pay.example.com')
    expect(html).toContain('Account number')
  })

  it('shows Paid when the paid date was not recorded', () => {
    const html = render({ status: 'paid', paidOn: null })
    expect(html).toContain('data-status="paid">Paid</p>')
  })

  it('shows Void and hides how to pay on a void invoice', () => {
    const html = render({ status: 'void' })
    expect(html).toContain('data-status="void">Void</p>')
    expect(html).not.toContain('How to pay')
  })

  it('shows the advance and the amount due', () => {
    const advance = advanceFor(totals.total, 5000, null)
    const html = render({}, { advance })
    expect(html).toContain('Advance (50%)')
    expect(html).toContain('Amount due')
    expect(html).toContain('31,500.00')

    const paidAdvance = render(
      {},
      { advance: advanceFor(totals.total, 5000, '2026-12-09T10:00:00Z') },
    )
    expect(paidAdvance).toContain('Advance (50%), paid')
    expect(paidAdvance).toContain('Amount due')

    const paidInvoice = render({ status: 'paid' }, { advance })
    expect(paidInvoice).toContain('Advance (50%)')
    expect(paidInvoice).not.toContain('Amount due')
  })

  it('shows a display currency with a conversion note', () => {
    const html = render({ display: { currency: 'USD', rate: 0.0033 } })
    expect(html).toContain('Shown in USD at 1 LKR = 0.0033 USD')
    expect(html).toContain('The invoice total is')
  })

  it('leaves the number out of a new draft', () => {
    expect(render({ number: null, status: 'draft' })).not.toContain('doc-mono')
  })
})
