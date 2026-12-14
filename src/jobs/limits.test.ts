import { afterEach, describe, expect, it, vi } from 'vitest'
import { dailyLimits } from './limits'

const defaults = {
  recurring: 25,
  invoiceReminders: 100,
  quoteReminders: 50,
  pushDevices: 20,
}

afterEach(() => vi.restoreAllMocks())

describe('dailyLimits', () => {
  it('keeps a day under 3,000 messages even at every maximum', () => {
    const top = dailyLimits({
      DAILY_RECURRING_LIMIT: '100000',
      DAILY_INVOICE_REMINDER_LIMIT: '100000',
      DAILY_QUOTE_REMINDER_LIMIT: '100000',
      DAILY_PUSH_DEVICE_LIMIT: '100000',
    })
    const digest = 1
    const total = Object.values(top).reduce((sum, n) => sum + n, digest)
    expect(total).toBeLessThan(3000)
  })

  it('uses the free plan defaults when nothing is set', () => {
    expect(dailyLimits({})).toEqual(defaults)
    expect(dailyLimits({ DAILY_RECURRING_LIMIT: ' ' })).toEqual(defaults)
  })

  it('reads each var', () => {
    expect(
      dailyLimits({
        DAILY_RECURRING_LIMIT: '30',
        DAILY_INVOICE_REMINDER_LIMIT: '200',
        DAILY_QUOTE_REMINDER_LIMIT: '1',
        DAILY_PUSH_DEVICE_LIMIT: '40',
      }),
    ).toEqual({
      recurring: 30,
      invoiceReminders: 200,
      quoteReminders: 1,
      pushDevices: 40,
    })
  })

  it('falls back on a bad value and lowers one above the maximum', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const bad of ['0', '-1', '2.5', 'ten']) {
      expect(dailyLimits({ DAILY_RECURRING_LIMIT: bad })).toEqual(defaults)
    }
    expect(dailyLimits({ DAILY_PUSH_DEVICE_LIMIT: '1000' }).pushDevices).toBe(
      500,
    )
    expect(warn).toHaveBeenCalledTimes(5)
  })
})
