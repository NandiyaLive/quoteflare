import { z } from 'zod'
import { percentToBps } from './decimal'
import { localDateTime } from './leads'

export const DEFAULT_CURRENCY = 'USD'

export const DEFAULT_CALCULATOR_TITLE = 'Price calculator'
export const DEFAULT_CALCULATOR_DESCRIPTION =
  'Work through the steps. The estimate updates as you choose.'

/**
 * Where a logo is served. The key is in the URL, so a new logo is a new URL and
 * the old one can be cached for good.
 */
export const logoUrl = (key: string) =>
  `/files/logo?v=${encodeURIComponent(key)}`

export const LOGO_MAX_BYTES = 1024 * 1024

export const LOGO_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
} as const

export const LOGO_ACCEPT = Object.keys(LOGO_TYPES).join(',')

export const DEFAULT_TIME_ZONE = 'Asia/Colombo'

/** The UTC time of the daily job, as `crons` in wrangler.toml sets it. */
const DAILY_RUN_UTC = '03:30'

/** The clock time in `timeZone` at which the daily job runs on `now`'s day. */
export const dailyRunTime = (timeZone: string, now: Date) =>
  localDateTime(
    new Date(`${now.toISOString().slice(0, 10)}T${DAILY_RUN_UTC}:00Z`),
    timeZone,
  ).time

let timeZones: Set<string> | undefined

/**
 * Whether `value` is an IANA zone this runtime knows. Node leaves `UTC` out of
 * `Intl.supportedValuesOf`, so it is accepted on its own.
 */
export const isTimeZone = (value: string) => {
  timeZones ??= new Set([...Intl.supportedValuesOf('timeZone'), 'UTC'])
  return timeZones.has(value)
}

export const timeZoneSchema = z
  .string()
  .trim()
  .refine(isTimeZone, 'Choose a time zone from the list')

export const settingsSchema = z.strictObject({
  businessName: z
    .string()
    .trim()
    .min(1, 'Business name is required')
    .max(120, 'Business name must be 120 characters or fewer'),
  address: z
    .string()
    .trim()
    .max(500, 'Address must be 500 characters or fewer'),
  email: z
    .string()
    .trim()
    .max(254, 'Email must be 254 characters or fewer')
    .refine(
      (value) => value === '' || z.email().safeParse(value).success,
      'Enter a valid email address',
    ),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code'),
  approvedCurrencies: z
    .array(z.string().regex(/^[A-Z]{3}$/, 'Use three-letter currency codes'))
    .max(30, 'Approve 30 currencies or fewer'),
  taxRate: z
    .string()
    .trim()
    .regex(
      /^\d{1,3}(\.\d{1,2})?$/,
      'Enter a percentage from 0 to 100 with up to two decimals',
    )
    .transform(percentToBps)
    .refine((bps) => bps <= 10000, 'Tax rate cannot be more than 100%'),
  invoicePrefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{1,12}$/, 'Use 1 to 12 letters, numbers or hyphens'),
  nextInvoiceNumber: z
    .string()
    .trim()
    .regex(/^\d{1,9}$/, 'Enter a whole number')
    .transform(Number)
    .refine((n) => n >= 1, 'Must be 1 or higher'),
  bankName: z
    .string()
    .trim()
    .max(120, 'Bank name must be 120 characters or fewer'),
  bankBranch: z
    .string()
    .trim()
    .max(120, 'Branch must be 120 characters or fewer'),
  bankAccountName: z
    .string()
    .trim()
    .max(120, 'Account name must be 120 characters or fewer'),
  bankAccountNumber: z
    .string()
    .trim()
    .max(40, 'Account number must be 40 characters or fewer'),
  bankSwiftCode: z
    .string()
    .trim()
    .max(11, 'SWIFT code must be 11 characters or fewer'),
  paymentInstructions: z
    .string()
    .trim()
    .max(2000, 'Payment instructions must be 2000 characters or fewer'),
  paymentTermDays: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, 'Enter a whole number of days')
    .transform(Number)
    .refine((n) => n <= 365, 'Use 365 days or fewer'),
  quoteValidityDays: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, 'Enter a whole number of days')
    .transform(Number)
    .refine((n) => n >= 1 && n <= 365, 'Use 1 to 365 days'),
  calculatorTitle: z
    .string()
    .trim()
    .max(80, 'Title must be 80 characters or fewer'),
  calculatorDescription: z
    .string()
    .trim()
    .max(300, 'Description must be 300 characters or fewer'),
  sendReminders: z.boolean(),
  sendLeadDigest: z.boolean(),
  phone: z.string().trim().max(40, 'Phone must be 40 characters or fewer'),
  signerName: z
    .string()
    .trim()
    .max(120, 'Signer name must be 120 characters or fewer'),
  quoteTerms: z
    .string()
    .trim()
    .max(5000, 'Quote terms must be 5000 characters or fewer'),
  timeZone: timeZoneSchema,
})

export type SettingsFormValues = z.input<typeof settingsSchema>
export type SettingsData = z.output<typeof settingsSchema>

/**
 * Whether invoices show a way to pay apart from a payment link on the
 * invoice: a bank detail or payment instructions.
 */
export const hasPaymentDetails = (
  settings: Pick<
    SettingsFormValues,
    | 'bankName'
    | 'bankBranch'
    | 'bankAccountName'
    | 'bankAccountNumber'
    | 'bankSwiftCode'
    | 'paymentInstructions'
  >,
) =>
  [
    settings.bankName,
    settings.bankBranch,
    settings.bankAccountName,
    settings.bankAccountNumber,
    settings.bankSwiftCode,
    settings.paymentInstructions,
  ].some((value) => value.trim() !== '')
