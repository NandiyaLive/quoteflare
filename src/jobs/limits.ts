import { MAX_REMINDERS_PER_RUN } from '#/lib/reminders'
import { MAX_PUSH_DEVICES_PER_RUN } from '#/server/lead-push'
import { MAX_QUOTE_REMINDERS_PER_RUN } from '#/server/quote-email'
import { MAX_SCHEDULES_PER_RUN } from './recurring'

/**
 * The per-run caps of the daily job. Each var raises or lowers one of them. The
 * defaults fit the Workers Free plan, so raise them only on a paid plan.
 */
const LIMITS = {
  recurring: {
    name: 'DAILY_RECURRING_LIMIT',
    fallback: MAX_SCHEDULES_PER_RUN,
    // 8 D1 queries each, and a paid plan allows 1,000 per invocation.
    max: 100,
  },
  invoiceReminders: {
    name: 'DAILY_INVOICE_REMINDER_LIMIT',
    fallback: MAX_REMINDERS_PER_RUN,
    max: 500,
  },
  quoteReminders: {
    name: 'DAILY_QUOTE_REMINDER_LIMIT',
    fallback: MAX_QUOTE_REMINDERS_PER_RUN,
    max: 500,
  },
  pushDevices: {
    name: 'DAILY_PUSH_DEVICE_LIMIT',
    fallback: MAX_PUSH_DEVICES_PER_RUN,
    // The IDs are bound in one statement, and D1 allows 100 values.
    max: 90,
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
