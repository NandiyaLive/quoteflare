/**
 * The per-run caps of the daily job. Each var raises or lowers one of them. The
 * cron only queues work, so a cap limits queue messages, not the cron's own
 * budget. The free plan allows 10,000 Queues operations a day, and a message
 * costs three (write, read, delete), so about 3,300 messages fit. The defaults
 * add up to about 200 messages a day and the maximums to 1,600.
 */
const LIMITS = {
  recurring: {
    name: 'DAILY_RECURRING_LIMIT',
    fallback: 25,
    max: 100,
  },
  invoiceReminders: {
    name: 'DAILY_INVOICE_REMINDER_LIMIT',
    fallback: 100,
    max: 500,
  },
  quoteReminders: {
    name: 'DAILY_QUOTE_REMINDER_LIMIT',
    fallback: 50,
    max: 500,
  },
  pushDevices: {
    name: 'DAILY_PUSH_DEVICE_LIMIT',
    fallback: 20,
    max: 500,
  },
} as const

type LimitKey = keyof typeof LIMITS

export type DailyLimits = Record<LimitKey, number>

export type DailyLimitVars = Partial<
  Record<(typeof LIMITS)[LimitKey]['name'], string>
>

/**
 * A var that is unset or empty takes the default. So does one that is not a
 * whole number of 1 or more, with a warning. One above the maximum is lowered
 * to it, with a warning.
 */
export function dailyLimits(vars: DailyLimitVars): DailyLimits {
  const read = (key: LimitKey) => {
    const { name, fallback, max } = LIMITS[key]
    const raw = String(vars[name] ?? '').trim()
    if (!raw) return fallback
    const value = Number(raw)
    if (!Number.isInteger(value) || value < 1) {
      console.warn(
        `daily: ${name} is not a positive whole number, using ${fallback}`,
      )
      return fallback
    }
    if (value > max) {
      console.warn(`daily: ${name} is above ${max}, using ${max}`)
      return max
    }
    return value
  }
  return {
    recurring: read('recurring'),
    invoiceReminders: read('invoiceReminders'),
    quoteReminders: read('quoteReminders'),
    pushDevices: read('pushDevices'),
  }
}
