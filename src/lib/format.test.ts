import { describe, expect, it } from 'vitest'
import {
  formatDatesInText,
  formatDateStamp,
  formatDay,
  formatLocalDate,
  formatMoment,
  formatTime,
} from './format'
import { dailyRunTime } from './settings'

describe('formatDay', () => {
  it('writes a plain date the admin way', () => {
    expect(formatDay('2026-12-19')).toBe('19 Dec 2026')
    expect(formatDay('2026-09-01')).toBe('1 Sep 2026')
  })

  it('writes nothing for no date', () => {
    expect(formatDay(null)).toBe('')
    expect(formatDay('')).toBe('')
  })
})

describe('formatMoment', () => {
  const at = '2026-12-11T06:15:00.000Z'

  it('writes the clock of the given time zone', () => {
    expect(formatMoment(at, 'Asia/Colombo')).toBe('11 Dec 2026, 11:45 AM')
    expect(formatMoment(at, 'Europe/London')).toBe('11 Dec 2026, 6:15 AM')
  })

  it('takes the date from the time zone too', () => {
    expect(formatMoment('2026-12-31T20:00:00Z', 'Asia/Colombo')).toBe(
      '1 Jan 2027, 1:30 AM',
    )
  })
})

describe('formatTime', () => {
  it('writes noon, midnight and the afternoon', () => {
    expect(formatTime('00:05')).toBe('12:05 AM')
    expect(formatTime('12:00')).toBe('12:00 PM')
    expect(formatTime('14:05')).toBe('2:05 PM')
  })
})

describe('formatDatesInText', () => {
  it('rewrites the dates in an event detail', () => {
    expect(formatDatesInText('Valid until 2026-11-30')).toBe(
      'Valid until 30 Nov 2026',
    )
    expect(formatDatesInText('2026-11-15')).toBe('15 Nov 2026')
  })

  it('leaves invoice numbers and impossible dates alone', () => {
    const text = 'INV-2026-0001, 2026-13-40'
    expect(formatDatesInText(text)).toBe(text)
  })
})

describe('dailyRunTime', () => {
  const december = new Date('2026-12-11T12:00:00Z')

  it('is the 03:30 UTC cron on the clock of the time zone', () => {
    expect(dailyRunTime('Asia/Colombo', december)).toBe('09:00')
    expect(dailyRunTime('Europe/London', december)).toBe('03:30')
  })
})

describe('local dates', () => {
  it('writes a Date as yyyy-MM-dd from its local parts', () => {
    expect(formatLocalDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(formatLocalDate(new Date(2026, 11, 19))).toBe('2026-12-19')
  })

  it('writes a timestamp as a short day', () => {
    expect(formatDateStamp(new Date(2026, 11, 19, 14).getTime())).toBe(
      '19 Dec 2026',
    )
  })
})
