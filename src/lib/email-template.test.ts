import { describe, expect, it } from 'vitest'
import {
  DEFAULT_INVOICE_EMAIL,
  fillTemplate,
  invoiceEmailSettingsSchema,
  invoiceEmailTemplateSchema,
  SAMPLE_VARIABLES,
} from './email-template'

describe('fillTemplate', () => {
  it('fills known placeholders and leaves unknown ones', () => {
    expect(
      fillTemplate('{{number}} / {{ total }} / {{nope}}', SAMPLE_VARIABLES),
    ).toBe('INV-0001 / USD 1,100.00 / {{nope}}')
  })
})

describe('invoiceEmailTemplateSchema', () => {
  it('accepts empty fields as "use the default"', () => {
    expect(
      invoiceEmailTemplateSchema.safeParse({
        subject: '',
        body: '',
        button: '',
      }).success,
    ).toBe(true)
  })

  it('rejects unknown placeholders', () => {
    const result = invoiceEmailTemplateSchema.safeParse({
      subject: 'Hi {{name}}',
      body: '',
      button: '',
    })
    expect(result.success).toBe(false)
  })
})

describe('invoiceEmailSettingsSchema', () => {
  const replyTo = (replyToEmail: string) =>
    invoiceEmailSettingsSchema.safeParse({
      ...DEFAULT_INVOICE_EMAIL,
      replyToEmail,
    }).success

  it('accepts an empty reply-to email and rejects a malformed one', () => {
    expect(replyTo('')).toBe(true)
    expect(replyTo('billing@acme.example')).toBe(true)
    expect(replyTo('nope')).toBe(false)
  })
})
