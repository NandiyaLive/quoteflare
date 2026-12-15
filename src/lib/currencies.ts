import { currencyFormat, formatMinor } from './decimal'

export type CurrencyOption = { code: string; name: string }

// Withdrawn codes that `Intl` still lists. Frankfurter does not quote them.
const WITHDRAWN = new Set(['HRK', 'SLL', 'ZWL'])

const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' })

/** Currencies `Intl` knows, except funds and metals (XAU, XDR, ...) and withdrawn codes, which have no rates. */
export const CURRENCY_OPTIONS: CurrencyOption[] = Intl.supportedValuesOf(
  'currency',
)
  .filter((code) => !code.startsWith('X') && !WITHDRAWN.has(code))
  .map((code) => ({ code, name: currencyNames.of(code) ?? code }))
  .sort((a, b) => a.code.localeCompare(b.code))

// ISO 4217 minor units for every currency that does not use 2. `Intl` reports
// different digits for AFN, ALL, COP, HUF, IDR and others, and stored amounts
// depend on the ISO value, so this table stays.
const MINOR_UNITS: Record<string, number> = {
  BHD: 3,
  BIF: 0,
  CLF: 4,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  IQD: 3,
  ISK: 0,
  JOD: 3,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  PYG: 0,
  RWF: 0,
  TND: 3,
  UGX: 0,
  UYI: 0,
  UYW: 4,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XAG: 0,
  XAU: 0,
  XBA: 0,
  XBB: 0,
  XBC: 0,
  XBD: 0,
  XDR: 0,
  XOF: 0,
  XPD: 0,
  XPF: 0,
  XPT: 0,
  XSU: 0,
  XTS: 0,
  XUA: 0,
  XXX: 0,
}

export const digitsOf = (currency: string) => MINOR_UNITS[currency] ?? 2

/** Converts base-currency cents to the smallest unit of `to`. */
export const convertMinor = (minor: number, rate: number, to: string) =>
  Math.round((minor / 100) * rate * 10 ** digitsOf(to))

export const formatConverted = (minor: number, currency: string) =>
  currencyFormat(currency).format(minor / 10 ** digitsOf(currency))

/** Currency a customer views amounts in and the rate from the base currency. */
export type DisplayCurrency = { currency: string; rate: number }

export const displayOf = (row: {
  displayCurrency: string | null
  displayRate: number | null
}): DisplayCurrency | null =>
  row.displayCurrency && row.displayRate && row.displayRate > 0
    ? { currency: row.displayCurrency, rate: row.displayRate }
    : null

/** Formats base-currency minor units in the display currency when there is one. */
export const moneyIn =
  (base: string, display: DisplayCurrency | null) => (minor: number) =>
    display
      ? formatConverted(
          convertMinor(minor, display.rate, display.currency),
          display.currency,
        )
      : formatMinor(minor, base)

/** Like `moneyIn`, without the currency symbol or code: "45,000.00". */
export const amountIn =
  (base: string, display: DisplayCurrency | null) => (minor: number) => {
    const currency = display?.currency ?? base
    const value = display
      ? convertMinor(minor, display.rate, display.currency) /
        10 ** digitsOf(currency)
      : minor / 100
    return currencyFormat(currency)
      .formatToParts(value)
      .filter((part) => part.type !== 'currency')
      .map((part) => part.value)
      .join('')
      .trim()
  }

/** Like `moneyIn`, with the base amount after a converted one: "€92.00 ($100.00)". */
export const moneyWithBase =
  (base: string, display: DisplayCurrency | null) => (minor: number) =>
    display
      ? `${moneyIn(base, display)(minor)} (${formatMinor(minor, base)})`
      : formatMinor(minor, base)
