import { z } from 'zod'
import { recurringIntervals, type RecurringInterval } from '#/db/schema'
import { formatDay } from './format'
import { addDays, dateSchema, invoiceItemSchema, toIsoDate } from './invoices'

export const RECURRING_INTERVAL_LABELS: Record<RecurringInterval, string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
}

export const MAX_RECURRING_ITEMS = 50

const MONTHS_PER_INTERVAL = { monthly: 1, quarterly: 3, yearly: 12 } as const

function addMonths(date: string, months: number) {
  const [year, month, day] = date.split('-').map(Number)
  const index = year * 12 + (month - 1) + months
  const targetYear = Math.floor(index / 12)
  const targetMonth = index % 12
  const lastDay = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0),
  ).getUTCDate()
  const value = new Date(
    Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)),
  )
  return toIsoDate(value)
}

export function addInterval(date: string, interval: RecurringInterval) {
  return interval === 'weekly'
    ? addDays(date, 7)
    : addMonths(date, MONTHS_PER_INTERVAL[interval])
}

/** The first run date after `today`, stepping from `from` one interval at a time. */
export function nextRunAfter(
  from: string,
  interval: RecurringInterval,
  today: string,
) {
  let next = addInterval(from, interval)
  while (next <= today) next = addInterval(next, interval)
  return next
}

export const MAX_RECURRING_RUNS = 999

/** Empty means the schedule has no end date. */
const endDateSchema = z.union([z.literal(''), dateSchema]).default('')

/** A whole number of invoices from 1 to 999, or empty for no limit. */
const maxRunsSchema = z
  .string()
  .trim()
  .regex(/^\d*$/, 'Enter a whole number of runs')
  .default('')
  .transform((value) => (value === '' ? null : Number(value)))
  .refine(
    (runs) => runs === null || (runs >= 1 && runs <= MAX_RECURRING_RUNS),
    `Use 1 to ${MAX_RECURRING_RUNS} runs`,
  )

export const recurringSchema = z
  .strictObject({
    id: z.string().min(1).max(64).optional(),
    /** When set and `clientId` is empty, the client is created from this quote's contact. */
    quoteId: z.string().min(1).max(64).optional(),
    clientId: z.string().max(64),
    interval: z.enum(recurringIntervals),
    nextRunDate: dateSchema,
    autoSend: z.boolean(),
    endDate: endDateSchema,
    maxRuns: maxRunsSchema,
    items: z
      .array(invoiceItemSchema)
      .min(1, 'Add at least one line item')
      .max(
        MAX_RECURRING_ITEMS,
        `Use ${MAX_RECURRING_ITEMS} line items or fewer`,
      ),
  })
  .refine((schedule) => schedule.clientId !== '' || schedule.quoteId, {
    path: ['clientId'],
    message: 'Choose a client',
  })
  .refine(
    (schedule) =>
      schedule.endDate === '' || schedule.endDate >= schedule.nextRunDate,
    {
      path: ['endDate'],
      message: 'The end date cannot be before the next run date',
    },
  )

export type RecurringFormValues = z.input<typeof recurringSchema>
export type RecurringData = z.output<typeof recurringSchema>

export const recurringActiveSchema = z.strictObject({
  id: z.string().min(1).max(64),
  active: z.boolean(),
})

type ScheduleEnd = {
  nextRunDate: string
  endDate: string | null
  maxRuns: number | null
  runCount: number
}

/**
 * Whether a schedule has reached its end: its next run falls after the end
 * date, or it has made `maxRuns` invoices. The daily job sets such a schedule
 * inactive and never runs it again.
 */
export const hasEnded = (schedule: ScheduleEnd) =>
  (schedule.endDate !== null && schedule.nextRunDate > schedule.endDate) ||
  (schedule.maxRuns !== null && schedule.runCount >= schedule.maxRuns)

export type ScheduleStatus = 'Active' | 'Paused' | 'Ended'

export const scheduleStatus = (
  schedule: ScheduleEnd & { active: boolean },
): ScheduleStatus =>
  hasEnded(schedule) ? 'Ended' : schedule.active ? 'Active' : 'Paused'

/** "Never", "On 19 Dec 2026", "After 3 runs", or both limits together. */
export function describeEnd({
  endDate,
  maxRuns,
}: Pick<ScheduleEnd, 'endDate' | 'maxRuns'>) {
  const runs =
    maxRuns === null ? '' : `${maxRuns} ${maxRuns === 1 ? 'run' : 'runs'}`
  if (endDate && runs) return `On ${formatDay(endDate)} or after ${runs}`
  if (endDate) return `On ${formatDay(endDate)}`
  return runs ? `After ${runs}` : 'Never'
}

/**
 * The dates of the next invoices the daily job would make, up to `count`, if
 * the schedule stays active. A run date already past runs today, and the one
 * after it steps from the old date, as the job does.
 */
export function upcomingRuns(
  { interval, ...schedule }: ScheduleEnd & { interval: RecurringInterval },
  today: string,
  count = 3,
) {
  const dates: string[] = []
  let { nextRunDate, runCount } = schedule
  while (
    dates.length < count &&
    !hasEnded({ ...schedule, nextRunDate, runCount })
  ) {
    dates.push(nextRunDate < today ? today : nextRunDate)
    nextRunDate = nextRunAfter(nextRunDate, interval, today)
    runCount++
  }
  return dates
}
