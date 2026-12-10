export const percentToBps = (value: string) => {
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export const bpsToPercent = (bps: number) => String(bps / 100)

export const decimalToMinor = (value: string) => {
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export const minorToDecimal = (minor: number) =>
  `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`

const currencyFormats = new Map<string, Intl.NumberFormat>()

/** Building a formatter costs far more than using one, so each is kept. */
export function currencyFormat(currency: string) {
  let format = currencyFormats.get(currency)
  if (!format) {
    format = new Intl.NumberFormat('en', { style: 'currency', currency })
    currencyFormats.set(currency, format)
  }
  return format
}

export const formatMinor = (minor: number, currency: string) =>
  currencyFormat(currency).format(minor / 100)

/** `formatMinor` without the currency, for columns that name it in the header. */
export const formatMinorAmount = (minor: number, currency: string) =>
  currencyFormat(currency)
    .formatToParts(minor / 100)
    .filter((part) => part.type !== 'currency')
    .map((part) => part.value)
    .join('')
    .trim()
