import { fieldErrors, dottedPath } from '#/lib/field-errors'
import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { getRequest, getRequestUrl } from '@tanstack/react-start/server'
import { createDb } from '#/db'
import {
  advancePaidSchema,
  duplicateInvoiceSchema,
  invoiceIdSchema,
  invoiceSchema,
  invoiceStatusChangeSchema,
} from '#/lib/invoices'
import { getInvoiceTimeline } from './timeline'
import { requireAdmin } from './admin-middleware'
import { listActiveClients } from './clients'
import { sendInvoiceEmail } from './invoice-email'
import {
  isInvoiceLinkRequest,
  isRateLimited,
  tooManyRequests,
} from './rate-limit'
import {
  applyStatusChange,
  createInvoice,
  duplicateInvoice,
  getPublicInvoice,
  getInvoice,
  listInvoices,
  loadInvoiceBusiness,
  setAdvancePaid,
  updateInvoice,
} from './invoices'
import { listServices } from './services'
import { loadInvoiceDefaults } from './settings'

export type SaveInvoiceActionResult =
  | { ok: true; id: string; number: string }
  | { ok: false; errors: Record<string, string> }

export const getInvoices = createServerFn()
  .middleware([requireAdmin])
  .handler(() => listInvoices(createDb(env.DB)))

export const getInvoiceDetail = createServerFn()
  .validator((input: unknown) => String(input))
  .middleware([requireAdmin])
  .handler(async ({ data }) => {
    const db = createDb(env.DB)
    const [detail, timeline] = await Promise.all([
      getInvoice(db, data),
      getInvoiceTimeline(db, data),
    ])
    return detail && { ...detail, timeline }
  })

export const getInvoiceFormContext = createServerFn()
  .middleware([requireAdmin])
  .handler(async () => {
    const db = createDb(env.DB)
    const [clients, services, defaults, business] = await Promise.all([
      listActiveClients(db),
      listServices(db, 'active'),
      loadInvoiceDefaults(db),
      loadInvoiceBusiness(db),
    ])
    return {
      clients: clients.map((c) => ({
        id: c.id,
        name: c.name,
        company: c.company,
        email: c.email,
        address: c.address,
      })),
      // Invoice lines are one-time, so recurring services are left out.
      services: services
        .filter((s) => s.billing === 'one_time')
        .map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          unitPrice: s.unitPrice,
          minQuantity: s.minQuantity,
          taxable: s.taxable,
        })),
      ...defaults,
      business,
    }
  })

export const saveInvoiceAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .middleware([requireAdmin])
  .handler(async ({ data }): Promise<SaveInvoiceActionResult> => {
    const parsed = invoiceSchema.safeParse(data)
    if (!parsed.success) {
      return { ok: false, errors: fieldErrors(parsed.error, dottedPath) }
    }
    const db = createDb(env.DB)
    const { id } = parsed.data
    const result = id
      ? await updateInvoice(db, id, parsed.data)
      : await createInvoice(db, parsed.data)
    return result.ok ? result : { ok: false, errors: { form: result.error } }
  })

export const changeInvoiceStatusAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => invoiceStatusChangeSchema.parse(input))
  .middleware([requireAdmin])
  .handler(({ data }) => applyStatusChange(createDb(env.DB), data))

export const duplicateInvoiceAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => duplicateInvoiceSchema.parse(input))
  .middleware([requireAdmin])
  .handler(({ data }) =>
    duplicateInvoice(createDb(env.DB), data.id, data.today),
  )

export const setAdvancePaidAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => advancePaidSchema.parse(input))
  .middleware([requireAdmin])
  .handler(({ data }) => setAdvancePaid(createDb(env.DB), data.id, data.paid))

export const sendInvoiceEmailAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => invoiceIdSchema.parse(input))
  .middleware([requireAdmin])
  .handler(({ data }) =>
    sendInvoiceEmail(
      createDb(env.DB),
      {
        apiKey: env.RESEND_API_KEY,
        from: env.EMAIL_FROM,
        origin: getRequestUrl().origin,
      },
      data.id,
    ),
  )

export const getPublicInvoiceAction = createServerFn()
  .validator((input: unknown) => String(input).slice(0, 64))
  .handler(async ({ data }) => {
    // server.ts limits page loads of /i/<token>, and rendering that page calls
    // this function inside the same request. Client-side navigation calls it
    // through the server function endpoint, so only those calls count here.
    const request = getRequest()
    if (
      !isInvoiceLinkRequest(request) &&
      (await isRateLimited(env.INVOICE_LIMITER, request))
    ) {
      throw tooManyRequests()
    }
    return getPublicInvoice(createDb(env.DB), data)
  })
