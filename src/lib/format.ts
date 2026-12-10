export function formatDate(
  date: Date | string | number | undefined,
  opts: Intl.DateTimeFormatOptions = {},
) {
  if (!date) return ''

  try {
    return new Intl.DateTimeFormat('en-US', {
      month: opts.month ?? 'long',
      day: opts.day ?? 'numeric',
      year: opts.year ?? 'numeric',
      ...opts,
    }).format(new Date(date))
  } catch {
    return ''
  }
}

const longDateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

/** "9 December 2026", as the quote and invoice layouts write it. Takes `YYYY-MM-DD` or a timestamp. */
export function formatLongDate(value: string | null) {
  if (!value) return ''
  const date = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value,
  )
  return Number.isNaN(date.getTime()) ? '' : longDateFormat.format(date)
}

/** Basis points as a percentage without trailing zeros: 1250 is "12.5". */
export const formatBps = (bps: number) => String(Number((bps / 100).toFixed(2)))
