import { formatDate } from '#/lib/format'

/** UTC, so the server and the browser render the same text. */
export const moment = (value: string) =>
  formatDate(value, {
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  })
