import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { DEFAULT_INVOICE_EMAIL } from '#/lib/email-template'
import { logoUrl, settingsSchema } from '#/lib/settings'
import {
  forgetSettings,
  getSettingsRow,
  loadInvoiceDefaults,
  loadToday,
  loadInvoiceEmailTemplate,
  loadSettings,
  readLogo,
  saveInvoiceEmailTemplate,
  saveSettings,
  storeLogo,
} from './settings'

let db: Db
let bucket: R2Bucket
let dispose: () => Promise<void>

beforeAll(async () => {
  const test = await createTestD1()
  db = createDb(test.d1)
  bucket = test.bucket
  dispose = test.dispose
})

afterAll(() => dispose())

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]
const png = (name = 'logo.png') =>
  new File([new Uint8Array(PNG)], name, { type: 'image/png' })

const input = {
  businessName: 'Acme Studio',
  address: '',
  email: '',
  currency: 'EUR',
  approvedCurrencies: ['USD', 'GBP'],
  taxRate: '7.25',
  invoicePrefix: 'ACM',
  nextInvoiceNumber: '5',
  bankName: 'First Bank',
  bankBranch: '',
  bankAccountName: 'Acme Studio',
  bankAccountNumber: '12345678',
  bankSwiftCode: '',
  paymentInstructions: 'IBAN 123',
  paymentTermDays: '14',
  quoteValidityDays: '30',
  calculatorTitle: '',
  calculatorDescription: '',
  sendReminders: false,
  sendLeadDigest: true,
  phone: '+94 77 123 4567',
  signerName: 'Sam Perera',
  quoteTerms: 'Prices are in USD.\nPayment is due in 14 days.',
  timeZone: 'Asia/Colombo',
}

beforeEach(async () => {
  await db.delete(schema.settings)
  const listed = await bucket.list()
  await Promise.all(listed.objects.map((o) => bucket.delete(o.key)))
})

describe('settings persistence', () => {
  it('returns defaults when no row exists', async () => {
    const loaded = await loadSettings(db)
    expect(loaded.values.businessName).toBe('')
    expect(loaded.logoKey).toBeNull()
  })

  it('creates the row on first save and updates it afterwards', async () => {
    await saveSettings(db, settingsSchema.parse(input))
    await saveSettings(
      db,
      settingsSchema.parse({ ...input, taxRate: '10', businessName: 'Acme 2' }),
    )
    const rows = await db.select().from(schema.settings)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      businessName: 'Acme 2',
      taxRateBps: 1000,
      currency: 'EUR',
      nextInvoiceNumber: 5,
      phone: '+94 77 123 4567',
      signerName: 'Sam Perera',
      quoteTerms: 'Prices are in USD.\nPayment is due in 14 days.',
    })
    expect((await loadSettings(db)).values.taxRate).toBe('10')
    expect((await loadSettings(db)).values.signerName).toBe('Sam Perera')
  })
})

describe('time zone', () => {
  it('defaults to Asia/Colombo and persists a new zone', async () => {
    expect((await loadSettings(db)).values.timeZone).toBe('Asia/Colombo')
    await saveSettings(
      db,
      settingsSchema.parse({ ...input, timeZone: 'Europe/London' }),
    )
    const [row] = await db.select().from(schema.settings)
    expect(row.timeZone).toBe('Europe/London')
    expect((await loadSettings(db)).values.timeZone).toBe('Europe/London')
  })

  it('refuses an unknown zone', () => {
    expect(
      settingsSchema.safeParse({ ...input, timeZone: 'Atlantis/Capital' })
        .success,
    ).toBe(false)
  })
})

describe('reminder toggle', () => {
  it('defaults to off and persists when switched on', async () => {
    await saveSettings(db, settingsSchema.parse(input))
    expect((await loadSettings(db)).values.sendReminders).toBe(false)
    await saveSettings(
      db,
      settingsSchema.parse({ ...input, sendReminders: true }),
    )
    expect((await loadSettings(db)).values.sendReminders).toBe(true)
  })

  it('rejects a non-boolean value', () => {
    expect(
      settingsSchema.safeParse({ ...input, sendReminders: 'yes' }).success,
    ).toBe(false)
  })
})

describe('payment term', () => {
  it('persists and loads back', async () => {
    await saveSettings(
      db,
      settingsSchema.parse({ ...input, paymentTermDays: '45' }),
    )
    expect((await loadSettings(db)).values.paymentTermDays).toBe('45')
    const [row] = await db.select().from(schema.settings)
    expect(row.paymentTermDays).toBe(45)
  })
})

describe('logo storage', () => {
  beforeEach(() => saveSettings(db, settingsSchema.parse(input)))

  it('stores a valid logo in R2 and records its key', async () => {
    const result = await storeLogo(db, bucket, png())
    expect(result.ok).toBe(true)
    const { logoKey } = await loadSettings(db)
    expect(logoKey).toMatch(/^logo\/[a-z0-9]{24}\.png$/)
    const object = await bucket.get(logoKey!)
    expect(object?.httpMetadata?.contentType).toBe('image/png')
  })

  it('rejects a file over 1 MB without storing it', async () => {
    const big = new File([new Uint8Array(2 * 1024 * 1024)], 'big.png', {
      type: 'image/png',
    })
    const result = await storeLogo(db, bucket, big)
    expect(result).toEqual({
      ok: false,
      error: 'The logo must be 1 MB or smaller. This file is 2.0 MB.',
    })
    expect((await bucket.list()).objects).toHaveLength(0)
    expect((await loadSettings(db)).logoKey).toBeNull()
  })

  it('rejects unsupported types and mismatched contents', async () => {
    const gif = new File([new Uint8Array(PNG)], 'a.gif', { type: 'image/gif' })
    expect((await storeLogo(db, bucket, gif)).ok).toBe(false)
    const fake = new File([new TextEncoder().encode('hello')], 'a.png', {
      type: 'image/png',
    })
    expect((await storeLogo(db, bucket, fake)).ok).toBe(false)
    const html = new File(['<html><script>1</script></html>'], 'a.svg', {
      type: 'image/svg+xml',
    })
    expect((await storeLogo(db, bucket, html)).ok).toBe(false)
    expect((await bucket.list()).objects).toHaveLength(0)
  })

  it('rejects an SVG with scripts or event handlers', async () => {
    for (const body of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"/>',
    ]) {
      const file = new File([body], 'a.svg', { type: 'image/svg+xml' })
      expect((await storeLogo(db, bucket, file)).ok).toBe(false)
    }
  })

  it('accepts an SVG and removes the previous logo object', async () => {
    await storeLogo(db, bucket, png())
    const first = (await loadSettings(db)).logoKey!
    const svg = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg"/>'],
      'a.svg',
      {
        type: 'image/svg+xml',
      },
    )
    expect((await storeLogo(db, bucket, svg)).ok).toBe(true)
    const second = (await loadSettings(db)).logoKey!
    expect(second).toMatch(/\.svg$/)
    expect(await bucket.head(first)).toBeNull()
    expect((await bucket.list()).objects).toHaveLength(1)
  })

  it('refuses a logo before settings exist', async () => {
    await db.delete(schema.settings)
    expect((await storeLogo(db, bucket, png())).ok).toBe(false)
    expect((await bucket.list()).objects).toHaveLength(0)
  })

  it('streams the logo with safe headers and honours If-None-Match', async () => {
    const missing = await readLogo(
      db,
      bucket,
      new Request('http://x/files/logo'),
    )
    expect(missing.status).toBe(404)

    await storeLogo(db, bucket, png())
    const { logoKey } = await loadSettings(db)
    const url = `http://x${logoUrl(logoKey!)}`
    const response = await readLogo(db, bucket, new Request(url))
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Cache-Control')).toBe(
      'public, max-age=31536000, immutable',
    )
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array(PNG),
    )

    const etag = response.headers.get('ETag')!
    const cached = await readLogo(
      db,
      bucket,
      new Request(url, { headers: { 'If-None-Match': etag } }),
    )
    expect(cached.status).toBe(304)
  })

  it('redirects a missing or old version to the current logo', async () => {
    await storeLogo(db, bucket, png())
    const first = (await loadSettings(db)).logoKey!
    const svg = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg"/>'],
      'a.svg',
      {
        type: 'image/svg+xml',
      },
    )
    await storeLogo(db, bucket, svg)
    const second = (await loadSettings(db)).logoKey!

    for (const old of ['http://x/files/logo', `http://x${logoUrl(first)}`]) {
      const response = await readLogo(db, bucket, new Request(old))
      expect(response.status).toBe(302)
      expect(response.headers.get('Location')).toBe(logoUrl(second))
    }
  })
})

describe('invoice email', () => {
  const template = {
    subject: 'Hi {{number}}',
    body: 'Pay up',
    button: 'Open',
    replyToEmail: 'replies@acme.example',
  }

  it('loads the default text when nothing is saved', async () => {
    expect(await loadInvoiceEmailTemplate(db)).toEqual({
      ...DEFAULT_INVOICE_EMAIL,
      replyToEmail: '',
    })
  })

  it('refuses to save before the settings row exists', async () => {
    expect(await saveInvoiceEmailTemplate(db, template)).toBe(false)
  })

  it('saves and loads, and is untouched by business details saves', async () => {
    await saveSettings(db, settingsSchema.parse(input))
    expect(await saveInvoiceEmailTemplate(db, template)).toBe(true)
    await saveSettings(db, settingsSchema.parse({ ...input, taxRate: '1' }))
    expect(await loadInvoiceEmailTemplate(db)).toEqual(template)
  })
})

describe('request-scoped settings read', () => {
  const counting = (d1: D1Database, onRun: (sql: string) => void) => {
    const wrap = (statement: D1PreparedStatement, sql: string) =>
      new Proxy(statement, {
        get(target, prop) {
          if (prop === 'bind') {
            return (...values: unknown[]) => wrap(target.bind(...values), sql)
          }
          if (['run', 'all', 'raw', 'first'].includes(prop as string)) {
            return (...args: unknown[]) => {
              onRun(sql)
              return (
                Reflect.get(target, prop, target) as (
                  ...args: unknown[]
                ) => unknown
              ).apply(target, args)
            }
          }
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    return new Proxy(d1, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => wrap(target.prepare(sql), sql)
        }
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }) as D1Database
  }

  it('reads the row once for loaders that each used to read it', async () => {
    const test = await createTestD1()
    try {
      const reads: string[] = []
      const scoped = createDb(
        counting(test.d1, (sql) => {
          if (/from "settings"/i.test(sql)) reads.push(sql)
        }),
      )
      await scoped.insert(schema.settings).values({
        id: 'main',
        businessName: 'Acme',
        timeZone: 'Asia/Colombo',
      })
      await loadToday(scoped)
      await loadSettings(scoped)
      await loadInvoiceDefaults(scoped, undefined, { refresh: false })
      await loadInvoiceEmailTemplate(scoped)
      expect(reads).toHaveLength(1)
    } finally {
      await test.dispose()
    }
  })

  it('does not share the row between two createDb calls', async () => {
    const test = await createTestD1()
    try {
      const first = createDb(test.d1)
      await first
        .insert(schema.settings)
        .values({ id: 'main', businessName: '' })
      expect((await getSettingsRow(first))?.businessName).toBe('')
      await first.update(schema.settings).set({ businessName: 'Changed' })
      expect((await getSettingsRow(createDb(test.d1)))?.businessName).toBe(
        'Changed',
      )
      forgetSettings(first)
      expect((await getSettingsRow(first))?.businessName).toBe('Changed')
    } finally {
      await test.dispose()
    }
  })
})
