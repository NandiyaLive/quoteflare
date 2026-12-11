import { describe, expect, it } from 'vitest'
import { hasEnded, recurringSchema } from './recurring'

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
