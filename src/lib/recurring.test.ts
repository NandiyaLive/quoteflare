import { describe, expect, it } from 'vitest'
import {
  describeEnd,
  hasEnded,
  recurringSchema,
  scheduleStatus,
  upcomingRuns,
} from './recurring'

const valid = {
  clientId: 'c1',
  interval: 'monthly',
  nextRunDate: '2026-12-15',
  autoSend: false,
  items: [{ description: 'Hosting', quantity: '1', unitPrice: '100' }],
}

const issuesFor = (patch: Record<string, unknown>) => {
  const result = recurringSchema.safeParse({ ...valid, ...patch })
  // A malformed date fails both the format and the real-date check.
  return result.success
    ? []
    : [...new Set(result.error.issues.map((i) => i.path[0]))]
}

describe('schedule ends', () => {
  it('never ends when both fields are left out or empty', () => {
    expect(recurringSchema.parse(valid)).toMatchObject({
      endDate: '',
      maxRuns: null,
    })
    expect(
      recurringSchema.parse({ ...valid, endDate: '', maxRuns: '' }),
    ).toMatchObject({ endDate: '', maxRuns: null })
  })

  it('accepts an end date on or after the next run date', () => {
    expect(issuesFor({ endDate: '2026-12-15' })).toEqual([])
    expect(issuesFor({ endDate: '2027-06-30' })).toEqual([])
  })

  it('refuses an end date before the next run date', () => {
    expect(issuesFor({ endDate: '2026-12-14' })).toEqual(['endDate'])
  })

  it('refuses an end date that is not a real date', () => {
    expect(issuesFor({ endDate: '2027-02-30' })).toEqual(['endDate'])
    expect(issuesFor({ endDate: 'soon' })).toEqual(['endDate'])
  })

  it.each([
    ['1', 1],
    ['12', 12],
    [' 999 ', 999],
  ])('accepts max runs %j', (maxRuns, runs) => {
    expect(recurringSchema.parse({ ...valid, maxRuns }).maxRuns).toBe(runs)
  })

  it.each(['0', '1000', '-1', '2.5', 'three'])(
    'refuses max runs %j',
    (maxRuns) => {
      expect(issuesFor({ maxRuns })).toEqual(['maxRuns'])
    },
  )
})

describe('hasEnded', () => {
  const schedule = {
    nextRunDate: '2027-01-15',
    endDate: null,
    maxRuns: null,
    runCount: 4,
  }

  it('is false without an end', () => {
    expect(hasEnded(schedule)).toBe(false)
  })

  it('is true once the next run falls after the end date', () => {
    expect(hasEnded({ ...schedule, endDate: '2027-01-15' })).toBe(false)
    expect(hasEnded({ ...schedule, endDate: '2027-01-14' })).toBe(true)
  })

  it('is true once the run count reaches the limit', () => {
    expect(hasEnded({ ...schedule, maxRuns: 5 })).toBe(false)
    expect(hasEnded({ ...schedule, maxRuns: 4 })).toBe(true)
  })
})

const running = {
  interval: 'monthly' as const,
  nextRunDate: '2026-12-15',
  endDate: null,
  maxRuns: null,
  runCount: 0,
}

describe('upcomingRuns', () => {
  it('lists three dates for a schedule that never ends', () => {
    expect(upcomingRuns(running, '2026-12-11')).toEqual([
      '2026-12-15',
      '2027-01-15',
      '2027-02-15',
    ])
  })

  it('stops at the runs left and at the end date', () => {
    expect(
      upcomingRuns({ ...running, maxRuns: 3, runCount: 1 }, '2026-12-11'),
    ).toHaveLength(2)
    expect(
      upcomingRuns({ ...running, endDate: '2027-01-15' }, '2026-12-11'),
    ).toEqual(['2026-12-15', '2027-01-15'])
    expect(
      upcomingRuns({ ...running, maxRuns: 2, runCount: 2 }, '2026-12-11'),
    ).toEqual([])
  })

  it('runs a missed date today and then steps from the old date', () => {
    expect(
      upcomingRuns({ ...running, nextRunDate: '2026-10-15' }, '2026-12-11'),
    ).toEqual(['2026-12-11', '2026-12-15', '2027-01-15'])
  })
})

describe('schedule status and end text', () => {
  it('says Ended over Active or Paused', () => {
    const ended = { ...running, maxRuns: 1, runCount: 1 }
    expect(scheduleStatus({ ...ended, active: false })).toBe('Ended')
    expect(scheduleStatus({ ...running, active: false })).toBe('Paused')
    expect(scheduleStatus({ ...running, active: true })).toBe('Active')
  })

  it('writes each way a schedule can end', () => {
    expect(describeEnd({ endDate: null, maxRuns: null })).toBe('Never')
    expect(describeEnd({ endDate: null, maxRuns: 1 })).toBe('After 1 run')
    expect(describeEnd({ endDate: '2027-01-15', maxRuns: 3 })).toBe(
      'On 15 Jan 2027 or after 3 runs',
    )
  })
})
