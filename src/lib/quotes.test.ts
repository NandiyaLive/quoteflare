import { describe, expect, it } from 'vitest'
import { totalsFor, type PricedLine, type PricingBreakdown } from './pricing'
import {
  applyChosenExtras,
  buildQuoteBreakdown,
  DEFAULT_QUOTE_SECTIONS,
  quoteCreateSchema,
  quoteEditSchema,
  quoteInvoiceItems,
  quoteItemValues,
  quoteRecurringItems,
  quoteSections,
  quoteResponseSchema,
  quotesToCsv,
  withoutChosenExtras,
} from './quotes'

const parse = (items: unknown[], discount = '0') =>
  quoteEditSchema.parse({
    id: 'q1',
    name: 'Jo',
    email: 'jo@example.com',
    items,
    discount,
    adminNote: '',
  })

const item = (over: Record<string, unknown> = {}) => ({
  name: 'Logo',
  quantity: '2',
  unitPrice: '100.50',
  taxable: true,
  ...over,
})

let n = 0
const id = () => String(++n)

const build = (items: unknown[], discount = '0', taxRateBps = 1000) => {
  const edit = parse(items, discount)
  return buildQuoteBreakdown(edit.items, edit.discount, taxRateBps, id)
}

describe('quoteEditSchema', () => {
  it('turns decimal strings into minor units', () => {
    const edit = parse([item()], '10')
    expect(edit.items[0]).toMatchObject({ quantity: 2, unitPrice: 10050 })
    expect(edit.discount).toBe(1000)
  })

  it('fills the item and text defaults', () => {
    const edit = parse([item()])
    expect(edit.items[0]).toMatchObject({
      details: '',
      billing: 'one_time',
      optional: false,
    })
    expect(edit).toMatchObject({
      company: '',
      projectTitle: '',
      projectSubtitle: '',
      intro: '',
      terms: '',
      sections: DEFAULT_QUOTE_SECTIONS,
    })
  })

  it('fills toggles left out of a partial set', () => {
    const edit = quoteCreateSchema.parse({
      name: 'Jo',
      email: 'jo@example.com',
      items: [item()],
      discount: '0',
      adminNote: '',
      sections: { logo: false, clientEmail: true },
    })
    expect(edit.sections).toEqual({
      ...DEFAULT_QUOTE_SECTIONS,
      logo: false,
      clientEmail: true,
    })
  })

  it.each([
    [{ name: ' ' }],
    [{ quantity: '0' }],
    [{ quantity: '1.5' }],
    [{ unitPrice: '1.234' }],
    [{ unitPrice: '-1' }],
    [{ billing: 'daily' }],
    [{ details: 'x'.repeat(2001) }],
    [{ description: 'Old field' }],
  ])('rejects the item %j', (over) => {
    expect(
      quoteEditSchema.safeParse({
        id: 'q1',
        name: 'Jo',
        email: 'jo@example.com',
        items: [item(over)],
        discount: '0',
        adminNote: '',
      }).success,
    ).toBe(false)
  })

  it('rejects unknown toggles and needs at least one item', () => {
    const base = {
      id: 'q1',
      name: 'Jo',
      email: 'jo@example.com',
      discount: '0',
      adminNote: '',
    }
    expect(quoteEditSchema.safeParse({ ...base, items: [] }).success).toBe(
      false,
    )
    expect(
      quoteEditSchema.safeParse({
        ...base,
        items: [item()],
        sections: { watermark: true },
      }).success,
    ).toBe(false)
  })
})

describe('quoteSections', () => {
  it('gives quotes without toggles the defaults', () => {
    expect(quoteSections(null)).toEqual(DEFAULT_QUOTE_SECTIONS)
    expect(DEFAULT_QUOTE_SECTIONS).toMatchObject({
      businessAddress: false,
      clientEmail: false,
      logo: true,
      signature: true,
    })
  })

  it('keeps stored booleans and ignores anything else', () => {
    expect(quoteSections({ terms: false, tax: 'no', watermark: true })).toEqual(
      { ...DEFAULT_QUOTE_SECTIONS, terms: false },
    )
  })
})

describe('buildQuoteBreakdown', () => {
  it('totals items, discount and tax on the taxable part', () => {
    const result = build(
      [
        item(),
        item({ name: 'Fee', quantity: '1', unitPrice: '50', taxable: false }),
      ],
      '25',
    )
    // 2 x 100.50 taxable + 50 not taxed = 251.00, less 25.00 discount.
    expect(result.subtotal).toBe(25100)
    expect(result.discountAmount).toBe(2500)
    // Discount reduces the taxable base pro rata: 20100 - 2004 = 18096, 10%.
    expect(result.taxAmount).toBe(1810)
    expect(result.total).toBe(25100 - 2500 + 1810)
    expect(result.lines).toHaveLength(2)
    expect(result.lines[0].serviceId).not.toBe(result.lines[1].serviceId)
  })

  it('splits required, recurring and optional items', () => {
    const result = build([
      item({
        name: 'Site',
        quantity: '1',
        unitPrice: '1000',
        details: 'Five pages',
      }),
      item({
        name: 'Hosting',
        quantity: '1',
        unitPrice: '20',
        billing: 'monthly',
      }),
      item({ name: 'Blog', quantity: '1', unitPrice: '300', optional: true }),
      item({
        name: 'Care plan',
        quantity: '1',
        unitPrice: '50',
        billing: 'yearly',
        optional: true,
      }),
    ])
    expect(result.lines.map((l) => [l.name, l.details])).toEqual([
      ['Site', 'Five pages'],
    ])
    expect(result.recurring.lines.map((l) => [l.name, l.billing])).toEqual([
      ['Hosting', 'monthly'],
    ])
    expect(result.optional?.map((l) => [l.name, l.billing, l.amount])).toEqual([
      ['Blog', 'one_time', 30000],
      ['Care plan', 'yearly', 5000],
    ])
    // Optional items add nothing to either total.
    expect(result).toMatchObject({
      subtotal: 100000,
      taxAmount: 10000,
      total: 110000,
    })
    expect(result.recurring).toMatchObject({ subtotal: 2000, total: 2200 })
    // Items without details store none.
    expect('details' in result.recurring.lines[0]).toBe(false)
  })

  it('caps a discount larger than the subtotal', () => {
    const result = build(
      [
        item(),
        item({
          name: 'Hosting',
          quantity: '1',
          unitPrice: '10',
          billing: 'monthly',
        }),
        item({ name: 'Extra', unitPrice: '500', optional: true }),
      ],
      '9999',
    )
    expect(result.discountAmount).toBe(result.subtotal)
    expect(result.taxAmount).toBe(0)
    expect(result.total).toBe(0)
    // The discount touches neither recurring nor optional lines.
    expect(result.recurring.total).toBe(1100)
    expect(result.optional?.[0].amount).toBe(100000)
  })

  it('leaves optional items out of the invoice and schedule items', () => {
    const result = build([
      item({ name: 'Site', quantity: '1', unitPrice: '1000' }),
      item({
        name: 'Hosting',
        quantity: '1',
        unitPrice: '20',
        billing: 'monthly',
      }),
      item({ name: 'Blog', quantity: '1', unitPrice: '300', optional: true }),
      item({
        name: 'Backups',
        quantity: '1',
        unitPrice: '5',
        billing: 'monthly',
        optional: true,
      }),
    ])
    expect(quoteInvoiceItems(result).map((i) => i.description)).toEqual([
      'Site',
    ])
    expect(
      quoteRecurringItems(result, 'monthly').map((i) => i.description),
    ).toEqual(['Hosting'])
  })

  it('gives back the items it was built from', () => {
    const items = [
      item({
        name: 'Site',
        quantity: '1',
        unitPrice: '1000.00',
        details: 'Five pages',
      }),
      item({
        name: 'Hosting',
        quantity: '1',
        unitPrice: '20.00',
        billing: 'monthly',
        taxable: false,
      }),
      item({
        name: 'Blog',
        quantity: '3',
        unitPrice: '300.25',
        optional: true,
      }),
    ]
    const values = quoteItemValues(build(items))
    expect(values).toEqual([
      { ...items[0], billing: 'one_time', optional: false },
      { ...items[1], details: '', optional: false },
      { ...items[2], details: '', billing: 'one_time' },
    ])
    expect(build(values)).toMatchObject({ total: build(items).total })
  })
})

describe('a breakdown saved before optional lines and details', () => {
  const line = (
    name: string,
    billing: PricedLine['billing'],
    options: PricedLine['options'] = [],
  ): PricedLine => ({
    serviceId: name,
    name,
    billing,
    quantity: 2,
    unitPrice: 1000,
    baseAmount: 2000,
    options,
    amount: 2000 + options.reduce((sum, o) => sum + o.amount, 0),
    taxable: true,
  })
  // Stored JSON from before this change: no `optional` key, no `details`.
  const stored: PricingBreakdown = JSON.parse(
    JSON.stringify({
      ...totalsFor(
        [
          line('Web', 'one_time', [
            { optionId: 'o', name: 'Rush', amount: 500 },
          ]),
        ],
        [line('Hosting', 'monthly')],
        1000,
        300,
      ),
      optional: undefined,
    }),
  )

  it('reads as having no optional lines and empty details', () => {
    expect(stored.optional).toBeUndefined()
    expect(quoteItemValues(stored)).toEqual([
      {
        name: 'Web',
        details: '',
        quantity: '2',
        unitPrice: '10.00',
        taxable: true,
        billing: 'one_time',
        optional: false,
      },
      {
        name: 'Web: Rush',
        details: '',
        quantity: '1',
        unitPrice: '5.00',
        taxable: true,
        billing: 'one_time',
        optional: false,
      },
      {
        name: 'Hosting',
        details: '',
        quantity: '2',
        unitPrice: '10.00',
        taxable: true,
        billing: 'monthly',
        optional: false,
      },
    ])
  })

  it('rebuilds to the same totals and invoice items', () => {
    const rebuilt = build(quoteItemValues(stored), '3')
    expect(rebuilt).toMatchObject({
      subtotal: stored.subtotal,
      discountAmount: stored.discountAmount,
      taxAmount: stored.taxAmount,
      total: stored.total,
      optional: [],
    })
    expect(rebuilt.recurring.total).toBe(stored.recurring.total)
    expect(quoteInvoiceItems(stored)).toHaveLength(2)
  })
})

describe('optional extras the client chooses', () => {
  // Site 1000 taxable, Fee 100 not taxed, discount 110. Extras: Blog 300
  // taxable, Photos 200 not taxed, Care plan 50 a year taxable.
  const offered = () =>
    build(
      [
        item({ name: 'Site', quantity: '1', unitPrice: '1000' }),
        item({ name: 'Fee', quantity: '1', unitPrice: '100', taxable: false }),
        item({ name: 'Blog', quantity: '1', unitPrice: '300', optional: true }),
        item({
          name: 'Photos',
          quantity: '2',
          unitPrice: '100',
          taxable: false,
          optional: true,
        }),
        item({
          name: 'Care plan',
          quantity: '1',
          unitPrice: '50',
          billing: 'yearly',
          optional: true,
        }),
      ],
      '110',
    )
  const idOf = (breakdown: PricingBreakdown, name: string) =>
    breakdown.optional!.find((line) => line.name === name)!.serviceId

  it('returns the breakdown as it is when nothing is chosen', () => {
    const breakdown = offered()
    expect(applyChosenExtras(breakdown, [], 1000)).toBe(breakdown)
  })

  it('moves chosen lines into the totals and keeps the rest optional', () => {
    const breakdown = offered()
    const result = applyChosenExtras(
      breakdown,
      [idOf(breakdown, 'Care plan'), idOf(breakdown, 'Blog')],
      1000,
    )!
    expect(result.lines.map((l) => [l.name, l.extra ?? false])).toEqual([
      ['Site', false],
      ['Fee', false],
      ['Blog', true],
    ])
    expect(result.recurring.lines.map((l) => [l.name, l.extra])).toEqual([
      ['Care plan', true],
    ])
    expect(result.optional?.map((l) => l.name)).toEqual(['Photos'])
    // 1400 subtotal, 1300 of it taxable. The 110 discount takes 102.14 off
    // the taxable part, so tax is 10% of 1197.86.
    expect(result).toMatchObject({
      subtotal: 140000,
      discountAmount: 11000,
      taxAmount: 11979,
      total: 140000 - 11000 + 11979,
    })
    expect(result.recurring).toMatchObject({
      subtotal: 5000,
      taxAmount: 500,
      total: 5500,
    })
  })

  it('leaves the one-time total alone for a recurring extra', () => {
    const breakdown = offered()
    const result = applyChosenExtras(
      breakdown,
      [idOf(breakdown, 'Care plan')],
      1000,
    )!
    expect(result.total).toBe(breakdown.total)
    expect(result.recurring.total).toBe(5500)
  })

  it('adds an untaxed extra to the total without tax', () => {
    const breakdown = offered()
    const result = applyChosenExtras(
      breakdown,
      [idOf(breakdown, 'Photos')],
      1000,
    )!
    expect(result.subtotal).toBe(breakdown.subtotal + 20000)
    // The fixed discount spreads over a larger untaxed part, so the tax
    // goes up by a little: 10% of (1000 - 110 x 1000/1300).
    expect(result.taxAmount).toBe(9154)
  })

  it('refuses an ID that is not an optional line, or a repeated one', () => {
    const breakdown = offered()
    const blog = idOf(breakdown, 'Blog')
    expect(applyChosenExtras(breakdown, ['nope'], 1000)).toBeNull()
    expect(applyChosenExtras(breakdown, [blog, blog], 1000)).toBeNull()
    const required = breakdown.lines[0].serviceId
    expect(applyChosenExtras(breakdown, [required], 1000)).toBeNull()
  })

  it('offers every extra again once the choice is undone', () => {
    const breakdown = offered()
    const chosen = applyChosenExtras(
      breakdown,
      [idOf(breakdown, 'Blog'), idOf(breakdown, 'Care plan')],
      1000,
    )!
    const undone = withoutChosenExtras(chosen, 1000)
    expect(undone.lines.map((l) => l.name)).toEqual(['Site', 'Fee'])
    expect(undone.recurring.lines).toEqual([])
    expect(undone.optional?.map((l) => [l.name, 'extra' in l])).toEqual([
      ['Photos', false],
      ['Blog', false],
      ['Care plan', false],
    ])
    expect(undone.total).toBe(breakdown.total)
    expect(withoutChosenExtras(breakdown, 1000)).toBe(breakdown)
  })
})

describe('quoteResponseSchema', () => {
  const base = { token: 't', version: 'a'.repeat(64) }

  it('takes optional extras with an acceptance', () => {
    expect(
      quoteResponseSchema.parse({ ...base, response: 'accepted' }),
    ).toMatchObject({ optionalIds: [] })
    expect(
      quoteResponseSchema.parse({
        ...base,
        response: 'accepted',
        optionalIds: ['x'],
      }),
    ).toMatchObject({ optionalIds: ['x'] })
  })

  it('refuses optional extras with a decline', () => {
    expect(
      quoteResponseSchema.safeParse({
        ...base,
        response: 'declined',
        optionalIds: ['x'],
      }).success,
    ).toBe(false)
    expect(
      quoteResponseSchema.safeParse({ ...base, response: 'declined' }).success,
    ).toBe(true)
  })
})

describe('quotesToCsv', () => {
  const row = {
    number: 'QUO-0001',
    createdAt: '2026-06-01T10:00:00.000Z',
    contactName: 'Jo, the "Boss"',
    contactEmail: 'jo@example.com',
    status: 'sent' as const,
    currency: 'USD',
    total: 12345,
    validUntil: '2026-07-01',
    message: 'Line one\nLine two',
    displayCurrency: null,
    displayRate: null,
  }

  it('writes a header and quotes cells that need it', () => {
    const [header, line] = quotesToCsv([row]).split('\r\n')
    expect(header).toBe(
      'Number,Received,Name,Email,Status,Currency,Total,Valid until,Message,Display currency,Display rate',
    )
    expect(line).toBe(
      'QUO-0001,2026-06-01T10:00:00.000Z,"Jo, the ""Boss""",jo@example.com,Sent,USD,123.45,2026-07-01,"Line one\nLine two",,',
    )
  })

  it('writes the display currency and rate when a quote has them', () => {
    const [, line] = quotesToCsv([
      { ...row, displayCurrency: 'EUR', displayRate: 0.92 },
    ]).split('\r\n')
    expect(line.endsWith(',EUR,0.92')).toBe(true)
  })

  it('defuses spreadsheet formulas and blanks missing values', () => {
    const csv = quotesToCsv([
      {
        ...row,
        number: null,
        validUntil: null,
        contactName: '=HYPERLINK("http://x")',
        message: '+1',
      },
    ])
    expect(csv).toContain('"\'=HYPERLINK(""http://x"")"')
    expect(csv).toContain(",'+1")
    expect(csv.split('\r\n')[1].startsWith(',2026')).toBe(true)
  })

  it('returns only the header for no rows', () => {
    expect(quotesToCsv([])).not.toContain('\r\n')
  })
})
