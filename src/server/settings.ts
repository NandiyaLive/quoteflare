import { localToday } from '#/lib/leads'
import { eq, sql } from 'drizzle-orm'
import type { Db } from '#/db'
import { schema } from '#/db'
import {
  DEFAULT_CURRENCY,
  DEFAULT_TIME_ZONE,
  LOGO_MAX_BYTES,
  LOGO_TYPES,
  logoUrl,
  type SettingsData,
  type SettingsFormValues,
} from '#/lib/settings'
import { bpsToPercent } from '#/lib/decimal'
import { createId } from '#/lib/id'
import { isSafeSvg } from '#/lib/svg'
import { withDefaults, type InvoiceEmailSettings } from '#/lib/email-template'
import { bumpCatalogueVersion } from './catalogue-version'
import { getRates, refreshRates } from './exchange-rates'

const { settings } = schema

type SettingsRow = typeof settings.$inferSelect

const settingsReads = new WeakMap<Db, Promise<SettingsRow | undefined>>()

/**
 * The settings row, read once for each `Db`. A `Db` from `createDb` lives for
 * one request or server function, so every loader that needs the row shares
 * one query. A write to the row calls `forgetSettings` first.
 */
export function getSettingsRow(db: Db): Promise<SettingsRow | undefined> {
  let read = settingsReads.get(db)
  if (!read) {
    read = (async () => db.query.settings.findFirst())()
    settingsReads.set(db, read)
    // A failed read must not be remembered.
    read.catch(() => settingsReads.delete(db))
  }
  return read
}

/** Drops the remembered row after a write to it. */
export const forgetSettings = (db: Db) => {
  settingsReads.delete(db)
}

export type LogoResult =
  { ok: true; key: string } | { ok: false; error: string }

const emptySettings: SettingsFormValues = {
  businessName: '',
  address: '',
  email: '',
  currency: DEFAULT_CURRENCY,
  approvedCurrencies: [],
  taxRate: '0',
  invoicePrefix: 'INV',
  nextInvoiceNumber: '1',
  bankName: '',
  bankBranch: '',
  bankAccountName: '',
  bankAccountNumber: '',
  bankSwiftCode: '',
  paymentInstructions: '',
  paymentTermDays: '14',
  quoteValidityDays: '30',
  calculatorTitle: '',
  calculatorDescription: '',
  sendReminders: false,
  sendLeadDigest: true,
  phone: '',
  signerName: '',
  quoteTerms: '',
  timeZone: DEFAULT_TIME_ZONE,
}

export async function loadSettings(db: Db) {
  const row = await getSettingsRow(db)
  if (!row) return { values: emptySettings, logoKey: null }
  const values: SettingsFormValues = {
    businessName: row.businessName,
    address: row.address,
    email: row.email,
    currency: row.currency,
    approvedCurrencies: row.approvedCurrencies,
    taxRate: bpsToPercent(row.taxRateBps),
    invoicePrefix: row.invoicePrefix,
    nextInvoiceNumber: String(row.nextInvoiceNumber),
    bankName: row.bankName,
    bankBranch: row.bankBranch,
    bankAccountName: row.bankAccountName,
    bankAccountNumber: row.bankAccountNumber,
    bankSwiftCode: row.bankSwiftCode,
    paymentInstructions: row.paymentInstructions,
    paymentTermDays: String(row.paymentTermDays),
    quoteValidityDays: String(row.quoteValidityDays),
    calculatorTitle: row.calculatorTitle,
    calculatorDescription: row.calculatorDescription,
    sendReminders: row.sendReminders,
    sendLeadDigest: row.sendLeadDigest,
    phone: row.phone,
    signerName: row.signerName,
    quoteTerms: row.quoteTerms,
    timeZone: row.timeZone,
  }
  return { values, logoKey: row.logoKey }
}

/**
 * Today's date in the business time zone, which is the day invoices fall due,
 * quotes expire and new documents are dated. Never take it from the server's
 * or the browser's clock.
 */
export async function loadToday(db: Db, now: Date = new Date()) {
  const row = await getSettingsRow(db)
  return localToday(now, row?.timeZone ?? DEFAULT_TIME_ZONE)
}

export async function loadInvoiceDefaults(
  db: Db,
  fetcher?: typeof fetch,
  options: { refresh?: boolean } = {},
) {
  const row = await getSettingsRow(db)
  const currency = row?.currency ?? DEFAULT_CURRENCY
  const approvedCurrencies = row?.approvedCurrencies ?? []
  return {
    currency,
    approvedCurrencies,
    rates: await getRates(
      db,
      currency,
      approvedCurrencies,
      fetcher,
      new Date(),
      options,
    ),
    taxRateBps: row?.taxRateBps ?? 0,
    paymentTermDays: row?.paymentTermDays ?? 14,
    timeZone: row?.timeZone ?? DEFAULT_TIME_ZONE,
  }
}

export async function saveSettings(db: Db, data: SettingsData) {
  forgetSettings(db)
  const columns = {
    businessName: data.businessName,
    address: data.address,
    email: data.email,
    currency: data.currency,
    approvedCurrencies: data.approvedCurrencies.filter(
      (code) => code !== data.currency,
    ),
    taxRateBps: data.taxRate,
    invoicePrefix: data.invoicePrefix,
    nextInvoiceNumber: data.nextInvoiceNumber,
    bankName: data.bankName,
    bankBranch: data.bankBranch,
    bankAccountName: data.bankAccountName,
    bankAccountNumber: data.bankAccountNumber,
    bankSwiftCode: data.bankSwiftCode,
    paymentInstructions: data.paymentInstructions,
    paymentTermDays: data.paymentTermDays,
    quoteValidityDays: data.quoteValidityDays,
    calculatorTitle: data.calculatorTitle,
    calculatorDescription: data.calculatorDescription,
    sendReminders: data.sendReminders,
    sendLeadDigest: data.sendLeadDigest,
    phone: data.phone,
    signerName: data.signerName,
    quoteTerms: data.quoteTerms,
    timeZone: data.timeZone,
  }
  await db
    .insert(settings)
    .values({ id: 'main', ...columns, catalogueVersion: 1 })
    .onConflictDoUpdate({
      target: settings.id,
      set: {
        ...columns,
        catalogueVersion: sql`${settings.catalogueVersion} + 1`,
      },
    })
  forgetSettings(db)
  // Fetch rates now so a newly approved currency shows up without waiting for
  // the daily job. A failed fetch keeps the stored rates.
  const refreshed = await refreshRates(
    db,
    columns.currency,
    columns.approvedCurrencies,
  )
  // The catalogue carries the rates, so a copy cached before them is stale.
  if (refreshed) await bumpCatalogueVersion(db)
}

const startsWith = (bytes: Uint8Array, magic: number[]) =>
  magic.every((b, i) => bytes[i] === b)

function matchesType(type: string, bytes: Uint8Array) {
  if (type === 'image/png') {
    return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  }
  if (type === 'image/jpeg') return startsWith(bytes, [0xff, 0xd8, 0xff])
  const head = new TextDecoder().decode(bytes.subarray(0, 2048))
  return /<svg[\s>]/i.test(head)
}

const formatSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

export async function storeLogo(
  db: Db,
  bucket: R2Bucket | undefined,
  file: File,
): Promise<LogoResult> {
  if (!bucket) {
    return {
      ok: false,
      error: 'Logo storage is not set up on this deployment.',
    }
  }
  if (file.size > LOGO_MAX_BYTES) {
    return {
      ok: false,
      error: `The logo must be 1 MB or smaller. This file is ${formatSize(file.size)}.`,
    }
  }
  const ext = LOGO_TYPES[file.type as keyof typeof LOGO_TYPES]
  if (!ext) {
    return { ok: false, error: 'The logo must be a PNG, JPG or SVG image.' }
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.byteLength > LOGO_MAX_BYTES) {
    return { ok: false, error: 'The logo must be 1 MB or smaller.' }
  }
  if (!matchesType(file.type, bytes)) {
    return { ok: false, error: 'The file contents do not match its type.' }
  }
  if (
    file.type === 'image/svg+xml' &&
    !isSafeSvg(new TextDecoder().decode(bytes))
  ) {
    return {
      ok: false,
      error: 'The SVG contains scripts or embedded content. Remove them.',
    }
  }

  const current = await db.query.settings.findFirst()
  if (!current) {
    return {
      ok: false,
      error: 'Save your business details before adding a logo.',
    }
  }

  const key = `logo/${createId()}.${ext}`
  await bucket.put(key, bytes, { httpMetadata: { contentType: file.type } })
  // The cached catalogue carries the logo key for the header.
  await db.batch([
    db.update(settings).set({ logoKey: key }).where(eq(settings.id, 'main')),
    bumpCatalogueVersion(db),
  ])
  forgetSettings(db)
  if (current.logoKey) await bucket.delete(current.logoKey)
  return { ok: true, key }
}

export async function readLogo(
  db: Db,
  bucket: R2Bucket | undefined,
  request: Request,
) {
  if (!bucket) return new Response('Not found', { status: 404 })
  const row = await db.query.settings.findFirst()
  if (!row?.logoKey) return new Response('Not found', { status: 404 })
  // The key is in the URL, so a page that still links an old logo, or none,
  // is sent to the current one and the current one never changes.
  const current = logoUrl(row.logoKey)
  const asked = new URL(request.url)
  if (asked.searchParams.get('v') !== row.logoKey) {
    return new Response(null, {
      status: 302,
      headers: { Location: current, 'Cache-Control': 'no-cache' },
    })
  }
  const object = await bucket.get(row.logoKey)
  if (!object) return new Response('Not found', { status: 404 })

  const headers = new Headers({
    'Content-Type':
      object.httpMetadata?.contentType ?? 'application/octet-stream',
    ETag: object.httpEtag,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  })
  if (request.headers.get('If-None-Match') === object.httpEtag) {
    return new Response(null, { status: 304, headers })
  }
  return new Response(object.body, { headers })
}

export async function loadInvoiceEmailTemplate(
  db: Db,
): Promise<InvoiceEmailSettings> {
  const row = await getSettingsRow(db)
  return {
    ...withDefaults({
      subject: row?.invoiceEmailSubject ?? '',
      body: row?.invoiceEmailBody ?? '',
      button: row?.invoiceEmailButton ?? '',
    }),
    replyToEmail: row?.replyToEmail ?? '',
  }
}

/** Needs an existing settings row, which the business details form creates. */
export async function saveInvoiceEmailTemplate(
  db: Db,
  email: InvoiceEmailSettings,
): Promise<boolean> {
  const updated = await db
    .update(settings)
    .set({
      invoiceEmailSubject: email.subject,
      invoiceEmailBody: email.body,
      invoiceEmailButton: email.button,
      replyToEmail: email.replyToEmail,
    })
    .where(eq(settings.id, 'main'))
    .returning({ id: settings.id })
  forgetSettings(db)
  return updated.length > 0
}
