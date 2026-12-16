import { data } from 'currency-codes'
import { describe, expect, it } from 'vitest'
import {
  convertMinor,
  CURRENCY_OPTIONS,
  digitsOf,
  displayOf,
  formatConverted,
  moneyIn,
  moneyWithBase,
} from './currencies'

describe('currencies', () => {
  it('lists ISO currencies without funds and metals', () => {
    const codes = CURRENCY_OPTIONS.map((c) => c.code)
    expect(codes).toContain('LKR')
    expect(codes).not.toContain('XAU')
  })

  it('keeps the ISO 4217 minor units of the old currency list', () => {
    for (const { code, digits } of data) expect(digitsOf(code)).toBe(digits)
  })

  it('names currencies and offers the rate-bearing codes', () => {
    const lkr = CURRENCY_OPTIONS.find((c) => c.code === 'LKR')
    expect(lkr?.name).toMatch(/Sri Lanka/)
    const codes = CURRENCY_OPTIONS.map((c) => c.code)
    for (const code of ['USD', 'EUR', 'JPY', 'GBP'])
      expect(codes).toContain(code)
    expect(codes).not.toContain('ZWL')
  })

  it('converts cents using the target currency digits', () => {
    expect(convertMinor(10000, 0.92, 'EUR')).toBe(9200)
    expect(convertMinor(10000, 150, 'JPY')).toBe(15000)
  })

  it('formats converted minor units', () => {
    expect(formatConverted(9200, 'EUR')).toBe('€92.00')
    expect(formatConverted(15000, 'JPY')).toBe('¥15,000')
  })

  it('formats in the base currency without a display currency', () => {
    expect(moneyIn('USD', null)(10000)).toBe('$100.00')
    expect(moneyWithBase('USD', null)(10000)).toBe('$100.00')
  })

  it('formats in the display currency and shows the base amount beside it', () => {
    const display = { currency: 'EUR', rate: 0.92 }
    expect(moneyIn('USD', display)(10000)).toBe('€92.00')
    expect(moneyWithBase('USD', display)(10000)).toBe('€92.00 ($100.00)')
  })

  it('ignores a stored display currency with no usable rate', () => {
    expect(displayOf({ displayCurrency: null, displayRate: null })).toBeNull()
    expect(displayOf({ displayCurrency: 'EUR', displayRate: 0 })).toBeNull()
    expect(displayOf({ displayCurrency: 'EUR', displayRate: 0.92 })).toEqual({
      currency: 'EUR',
      rate: 0.92,
    })
  })
})
