import { z } from 'zod'
import { DEFAULT_CURRENCY } from './settings'
import { formatMinor } from './decimal'

export const TEMPLATE_VARIABLES = [
  'businessName',
  'number',
  'total',
  'dueDate',
] as const

export type TemplateVariables = Record<
  (typeof TEMPLATE_VARIABLES)[number],
  string
>

export const DEFAULT_INVOICE_EMAIL = {
  subject: 'Invoice {{number}} from {{businessName}}',
  body: 'Invoice {{number}} from {{businessName}} is ready.\n\nAmount due: {{total}}\nDue date: {{dueDate}}',
  button: 'View the invoice',
}

/** What the settings preview fills in, written as a real email would be. */
export const sampleVariables = (settings: {
  businessName: string
  currency: string
}): TemplateVariables => ({
  businessName: settings.businessName || 'Your business',
  number: 'INV-0001',
  total: formatMinor(110000, settings.currency || DEFAULT_CURRENCY),
  dueDate: '1 December 2026',
})

const unknownVariables = (value: string) =>
  [...value.matchAll(/\{\{\s*(\w+)\s*\}\}/g)]
    .map((m) => m[1])
    .filter((name) => !(TEMPLATE_VARIABLES as readonly string[]).includes(name))

const knownVariablesOnly = (value: string) =>
  unknownVariables(value).length === 0

const variableMessage = `Use only ${TEMPLATE_VARIABLES.map((v) => `{{${v}}}`).join(', ')}`

export const invoiceEmailTemplateSchema = z.strictObject({
  subject: z
    .string()
    .trim()
    .max(200, 'Subject must be 200 characters or fewer')
    .refine(knownVariablesOnly, variableMessage),
  body: z
    .string()
    .trim()
    .max(2000, 'Message must be 2000 characters or fewer')
    .refine(knownVariablesOnly, variableMessage),
  button: z
    .string()
    .trim()
    .max(60, 'Button label must be 60 characters or fewer')
    .refine(knownVariablesOnly, variableMessage),
})

export type InvoiceEmailTemplate = z.infer<typeof invoiceEmailTemplateSchema>

/** What the invoice email card saves: the template and the reply-to address. */
export const invoiceEmailSettingsSchema = invoiceEmailTemplateSchema.extend({
  replyToEmail: z
    .string()
    .trim()
    .max(254, 'Reply-to email must be 254 characters or fewer')
    .refine(
      (value) => value === '' || z.email().safeParse(value).success,
      'Enter a valid email address',
    ),
})

export type InvoiceEmailSettings = z.infer<typeof invoiceEmailSettingsSchema>

/** Replaces `{{name}}` placeholders. Unknown names are left as written. */
export function fillTemplate(
  template: string,
  vars: Readonly<Record<string, string>>,
) {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) =>
    Object.hasOwn(vars, name) ? vars[name] : match,
  )
}

/** An empty field means "use the default". */
export const withDefaults = (
  template: InvoiceEmailTemplate,
): InvoiceEmailTemplate => ({
  subject: template.subject || DEFAULT_INVOICE_EMAIL.subject,
  body: template.body || DEFAULT_INVOICE_EMAIL.body,
  button: template.button || DEFAULT_INVOICE_EMAIL.button,
})
