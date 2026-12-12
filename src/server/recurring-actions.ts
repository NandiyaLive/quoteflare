import { fieldErrors, dottedPath } from '#/lib/field-errors'
import { DEFAULT_CURRENCY } from '#/lib/settings'
import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { createDb } from '#/db'
import { recurringActiveSchema, recurringSchema } from '#/lib/recurring'
import { requireAdmin } from './admin-middleware'
import { listActiveClients } from './clients'
import { listServices } from './services'
import {
  getSchedule,
  listSchedules,
  saveSchedule,
  setScheduleActive,
} from './recurring'

export type SaveRecurringActionResult =
  { ok: true; id: string } | { ok: false; errors: Record<string, string> }

export const getSchedules = createServerFn()
  .middleware([requireAdmin])
  .handler(() => listSchedules(createDb(env.DB)))

export const getScheduleDetail = createServerFn()
  .validator((input: unknown) => String(input))
  .middleware([requireAdmin])
  .handler(async ({ data }) => {
    const db = createDb(env.DB)
    const [values, [row]] = await Promise.all([
      getSchedule(db, data),
      listSchedules(db, data),
    ])
    return values && row
      ? { values, active: row.active, runCount: row.runCount }
      : null
  })

export const getRecurringFormContext = createServerFn()
  .middleware([requireAdmin])
  .handler(async () => {
    const db = createDb(env.DB)
    const [clients, services, settings] = await Promise.all([
      listActiveClients(db),
      listServices(db, 'active'),
      db.query.settings.findFirst(),
    ])
    return {
      clients: clients.map((c) => ({
        id: c.id,
        name: c.name,
        company: c.company,
      })),
      // A one-time service would be billed again on every run.
      services: services
        .filter((s) => s.billing !== 'one_time')
        .map((s) => ({
          id: s.id,
          name: s.name,
          billing: s.billing,
          unitPrice: s.unitPrice,
          minQuantity: s.minQuantity,
          taxable: s.taxable,
        })),
      currency: settings?.currency ?? DEFAULT_CURRENCY,
      taxRateBps: settings?.taxRateBps ?? 0,
      paymentTermDays: settings?.paymentTermDays ?? 14,
    }
  })

export const saveScheduleAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .middleware([requireAdmin])
  .handler(async ({ data }): Promise<SaveRecurringActionResult> => {
    const parsed = recurringSchema.safeParse(data)
    if (!parsed.success) {
      return { ok: false, errors: fieldErrors(parsed.error, dottedPath) }
    }
    const result = await saveSchedule(createDb(env.DB), parsed.data)
    return result.ok ? result : { ok: false, errors: { form: result.error } }
  })

export const setScheduleActiveAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => recurringActiveSchema.parse(input))
  .middleware([requireAdmin])
  .handler(async ({ data }) => ({
    ok: await setScheduleActive(createDb(env.DB), data.id, data.active),
  }))
