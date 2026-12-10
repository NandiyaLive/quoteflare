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

/**
 * A timestamp with the date and time, such as "Dec 10, 2026, 08:15". In UTC,
 * so the server and the browser render the same text.
 */
export const formatMoment = (value: string) =>
  formatDate(value, {
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  })
