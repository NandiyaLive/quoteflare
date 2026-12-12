import { fieldErrors, firstSegment } from '#/lib/field-errors'
import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { createDb } from '#/db'
import {
  invoiceEmailSettingsSchema,
  invoiceEmailTemplateSchema,
  sampleVariables,
  withDefaults,
} from '#/lib/email-template'
import { settingsSchema } from '#/lib/settings'
import { requireAdmin } from './admin-middleware'
import { buildInvoiceEmail } from './invoice-email'
import {
  loadBranding,
  loadInvoiceEmailTemplate,
  loadSettings,
  saveInvoiceEmailTemplate,
  saveSettings,
  storeLogo,
} from './settings'

export type SaveSettingsResult =
  { ok: true } | { ok: false; errors: Record<string, string> }

export const getSettings = createServerFn()
  .middleware([requireAdmin])
  .handler(async () => ({
    ...(await loadSettings(createDb(env.DB))),
    logoStorage: Boolean(env.FILES),
  }))

/** For the admin layout, so every page writes times in the same zone. */
export const getTimeZone = createServerFn()
  .middleware([requireAdmin])
  .handler(async () => (await loadSettings(createDb(env.DB))).values.timeZone)

export const getBranding = createServerFn().handler(() =>
  loadBranding(createDb(env.DB)),
)

export const updateSettings = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .middleware([requireAdmin])
  .handler(async ({ data }): Promise<SaveSettingsResult> => {
    const parsed = settingsSchema.safeParse(data)
    if (!parsed.success) {
      return { ok: false, errors: fieldErrors(parsed.error, firstSegment) }
    }
    await saveSettings(createDb(env.DB), parsed.data)
    return { ok: true }
  })

export const uploadLogo = createServerFn({ method: 'POST' })
  .validator((input: unknown) => {
    const file = input instanceof FormData ? input.get('logo') : null
    if (!(file instanceof File))
      throw new Error('Choose a logo file to upload.')
    return file
  })
  .middleware([requireAdmin])
  .handler(({ data }) => storeLogo(createDb(env.DB), env.FILES, data))

export const getInvoiceEmailTemplate = createServerFn()
  .middleware([requireAdmin])
  .handler(() => loadInvoiceEmailTemplate(createDb(env.DB)))

export const updateInvoiceEmailTemplate = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .middleware([requireAdmin])
  .handler(async ({ data }): Promise<SaveSettingsResult> => {
    const parsed = invoiceEmailSettingsSchema.safeParse(data)
    if (!parsed.success) {
      return { ok: false, errors: fieldErrors(parsed.error, firstSegment) }
    }
    const saved = await saveInvoiceEmailTemplate(createDb(env.DB), parsed.data)
    if (!saved) {
      return {
        ok: false,
        errors: { form: 'Save your business details first.' },
      }
    }
    return { ok: true }
  })

export const previewInvoiceEmail = createServerFn({ method: 'POST' })
  .validator((input: unknown) => invoiceEmailTemplateSchema.parse(input))
  .middleware([requireAdmin])
  .handler(async ({ data }) => {
    const settings = await loadSettings(createDb(env.DB))
    const email = await buildInvoiceEmail(
      { ...sampleVariables(settings.values), url: '#' },
      withDefaults(data),
    )
    return { subject: email.subject, html: email.html }
  })
