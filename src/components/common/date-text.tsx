import { useLoaderData } from '@tanstack/react-router'
import { formatDay, formatMoment } from '#/lib/format'
import { localToday } from '#/lib/leads'

// Admin only: the time zone comes from the `/admin` layout's loader, so the
// server and the browser render the same text.

export const useTimeZone = () =>
  useLoaderData({ from: '/admin', select: (data) => data.timeZone })

/** Today's date in the business time zone, as `YYYY-MM-DD`. */
export const useToday = () => localToday(new Date(), useTimeZone())

/** The day of a timestamp, such as "19 Dec 2026". */
export function Day({ at }: { at: string }) {
  const timeZone = useTimeZone()
  return formatDay(localToday(new Date(at), timeZone))
}

/** A timestamp, such as "19 Dec 2026, 2:05 PM". */
export function Moment({ at }: { at: string }) {
  const timeZone = useTimeZone()
  return <time dateTime={at}>{formatMoment(at, timeZone)}</time>
}
