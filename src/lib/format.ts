import { isIsoDate, localDateTime } from './leads'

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

// Spelled out here rather than taken from `Intl`, whose short month names differ
// between ICU versions ("Sep" or "Sept") and would then differ between the
// server and the browser.
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** "19 Dec 2026", for admin tables and cards. Takes `YYYY-MM-DD`. */
export function formatDay(date: string | null) {
  if (!date || !isIsoDate(date)) return ''
  const [year, month, day] = date.split('-').map(Number)
  return `${day} ${SHORT_MONTHS[month - 1]} ${year}`
}

/** "2:05 PM", from a 24-hour `HH:mm`. */
export function formatTime(time: string) {
  const [hour, minute] = time.split(':')
  const suffix = Number(hour) < 12 ? 'AM' : 'PM'
  return `${Number(hour) % 12 || 12}:${minute} ${suffix}`
}

/** A timestamp as "19 Dec 2026, 2:05 PM" on the clock of `timeZone`. */
export function formatMoment(value: string, timeZone: string) {
  const moment = new Date(value)
  if (Number.isNaN(moment.getTime())) return ''
  const { date, time } = localDateTime(moment, timeZone)
  return `${formatDay(date)}, ${formatTime(time)}`
}

/** `text` with every `YYYY-MM-DD` date in it written as `formatDay` does. */
export const formatDatesInText = (text: string) =>
  text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => formatDay(date) || date)

/** `yyyy-MM-dd` from a `Date`'s local year, month and day. */
export function formatLocalDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** "19 Dec 2026" for a timestamp in milliseconds, on the browser's local calendar. */
export const formatDateStamp = (ms: number) =>
  formatDay(formatLocalDate(new Date(ms)))
