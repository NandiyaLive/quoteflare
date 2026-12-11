import { describe, expect, it } from 'vitest'
import { formatMinor } from './decimal'
import {
  DEFAULT_INVOICE_EMAIL,
  fillTemplate,
  invoiceEmailSettingsSchema,
  invoiceEmailTemplateSchema,
  sampleVariables,
} from './email-template'

describe('fillTemplate', () => {
  it('fills known placeholders and leaves unknown ones', () => {
    expect(
      fillTemplate(
        '{{number}} / {{ total }} / {{dueDate}} / {{nope}}',
        sampleVariables({ businessName: '', currency: 'LKR' }),
      ),
    ).toBe(
      `INV-0001 / ${formatMinor(110000, 'LKR')} / 1 December 2026 / {{nope}}`,
    )
  })

  it('fills the sample with the business name and base currency', () => {
    expect(
      sampleVariables({ businessName: 'Studio & Co', currency: 'USD' }),
    ).toMatchObject({
      businessName: 'Studio & Co',
      total: formatMinor(110000, 'USD'),
    })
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
