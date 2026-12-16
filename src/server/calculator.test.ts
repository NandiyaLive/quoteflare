import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { createId } from '#/lib/id'
import { packageSchema } from '#/lib/packages'
import { serviceSchema } from '#/lib/services'
import { settingsSchema } from '#/lib/settings'
import { loadCalculatorCatalog, loadPublicCatalogue } from './calculator'
import { readCatalogueVersion } from './catalogue-version'
import {
  reorderPackages,
  savePackage,
  savePackageCategories,
  setPackageActive,
} from './packages'
import {
  reorderServices,
  saveCategories,
  saveService,
  setServiceActive,
  setServiceDependencies,
} from './services'
import { saveSettings, storeLogo } from './settings'

let db: Db
let queries = 0
let dispose: () => Promise<void>

beforeAll(async () => {
  const test = await createTestD1()
  // Counts the statements D1 runs, alone or in a batch.
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(statement, {
      get(target, prop) {
        if (prop === 'bind') {
          return (...values: unknown[]) => wrap(target.bind(...values))
        }
        if (['run', 'all', 'raw', 'first'].includes(prop as string)) {
          return (...args: unknown[]) => {
            queries += 1
            const run = Reflect.get(target, prop, target) as (
              ...args: unknown[]
            ) => unknown
            return run.apply(target, args)
          }
        }
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  const d1 = new Proxy(test.d1, {
    get(target, prop) {
      if (prop === 'prepare') {
        return (sql: string) => wrap(target.prepare(sql))
      }
      if (prop === 'batch') {
        return (statements: D1PreparedStatement[]) => {
          queries += statements.length
          return target.batch(statements)
        }
      }
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  db = createDb(d1)
  dispose = test.dispose
})

afterAll(() => dispose())

const settingsForm = {
  businessName: 'Acme',
  address: '',
  email: '',
  currency: 'USD',
  approvedCurrencies: [] as string[],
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
  timeZone: 'Asia/Colombo',
}

beforeEach(async () => {
  for (const table of [
    schema.packageItems,
    schema.packages,
    schema.packageCategories,
    schema.serviceDependencies,
    schema.serviceOptions,
    schema.serviceOptionGroups,
    schema.services,
    schema.serviceCategories,
    schema.exchangeRates,
    schema.settings,
  ]) {
    await db.delete(table)
  }
  await saveSettings(db, settingsSchema.parse(settingsForm))
})

/** A Cache API stand-in that keeps responses by URL. */
const fakeCache = () => {
  const entries = new Map<string, Response>()
  return {
    entries,
    match: async (request: Request | string) =>
      entries.get(typeof request === 'string' ? request : request.url)?.clone(),
    put: async (request: Request | string, response: Response) => {
      entries.set(typeof request === 'string' ? request : request.url, response)
    },
  } as unknown as Cache & { entries: Map<string, Response> }
}

const serviceForm = {
  name: 'Service',
  description: '',
  note: '',
  unitLabel: 'unit',
  unitPrice: '10',
  pricingMode: 'fixed',
  billing: 'one_time',
  categoryId: '',
  minQuantity: '1',
  maxQuantity: '',
  quantityStep: '1',
  taxable: true,
  isPrivate: false,
  alwaysIncluded: false,
  estimatedDaysMin: '',
  estimatedDaysMax: '',
  requires: [] as string[],
  groups: [] as unknown[],
  options: [] as unknown[],
}

const addService = async (name: string, extra = {}) => {
  const result = await saveService(
    db,
    serviceSchema.parse({ ...serviceForm, name, ...extra }),
  )
  if (!result.ok) throw new Error(JSON.stringify(result))
  return result.id
}

const addPackage = async (name: string, serviceId: string) => {
  const result = await savePackage(
    db,
    packageSchema.parse({
      name,
      description: '',
      categoryId: '',
      isPrivate: false,
      items: [{ serviceId, quantity: '1', optionIds: [] }],
    }),
  )
  if (!result.ok) throw new Error(JSON.stringify(result))
  return result.id
}

describe('loadCalculatorCatalog', () => {
  it('loads the catalogue in one batch and reads rates without fetching', async () => {
    const id = await addService('Web')
    await addPackage('Starter', id)
    await db.update(schema.settings).set({ approvedCurrencies: ['EUR', 'GBP'] })
    await db.insert(schema.exchangeRates).values([
      {
        base: 'USD',
        quote: 'EUR',
        rate: 0.9,
        fetchedAt: '2020-01-01T00:00:00Z',
      },
      {
        base: 'USD',
        quote: 'JPY',
        rate: 150,
        fetchedAt: '2020-01-01T00:00:00Z',
      },
      {
        base: 'EUR',
        quote: 'GBP',
        rate: 0.85,
        fetchedAt: '2020-01-01T00:00:00Z',
      },
    ])

    const before = queries
    const catalog = await loadCalculatorCatalog(db)
    // Services, categories, options, groups, requirements, packages, package
    // categories, package items, settings and rates.
    expect(queries - before).toBe(10)
    expect(catalog.rates).toEqual({ EUR: 0.9 })
    expect(catalog.services.map((s) => s.name)).toEqual(['Web'])
    expect(catalog.packages.map((p) => p.name)).toEqual(['Starter'])
    expect(catalog.businessName).toBe('Acme')
  })
})

describe('loadPublicCatalogue', () => {
  it('serves a second visit from the cache with one query', async () => {
    await addService('Web')
    const cache = fakeCache()

    await loadPublicCatalogue(db, { cache })
    expect(cache.entries.size).toBe(1)
    const [entry] = cache.entries.values()
    expect(entry.headers.get('Cache-Control')).toBe('public, max-age=300')

    const before = queries
    const second = await loadPublicCatalogue(db, { cache })
    expect(queries - before).toBe(1)
    expect(second.services.map((s) => s.name)).toEqual(['Web'])
  })

  it('shows a service edit, archive, reorder and new dependency on the next visit', async () => {
    const cache = fakeCache()
    const web = await addService('Web')
    const seo = await addService('SEO')
    const names = async () =>
      (await loadPublicCatalogue(db, { cache })).services.map((s) => s.name)
    expect(await names()).toEqual(['Web', 'SEO'])

    await saveService(
      db,
      serviceSchema.parse({ ...serviceForm, name: 'Website', id: web }),
    )
    expect(await names()).toEqual(['Website', 'SEO'])

    await reorderServices(db, [seo, web])
    expect(await names()).toEqual(['SEO', 'Website'])

    await setServiceActive(db, seo, false)
    expect(await names()).toEqual(['Website'])

    await setServiceActive(db, seo, true)
    await setServiceDependencies(db, web, [seo])
    const catalog = await loadPublicCatalogue(db, { cache })
    expect(catalog.services.find((s) => s.id === web)?.requires).toEqual([seo])
  })

  it('shows category, package and settings changes on the next visit', async () => {
    const cache = fakeCache()
    const web = await addService('Web')
    const load = () => loadPublicCatalogue(db, { cache })
    expect((await load()).categories).toEqual([])

    await saveCategories(db, [{ name: 'Build' }])
    expect((await load()).categories.map((c) => c.name)).toEqual(['Build'])

    const pack = await addPackage('Starter', web)
    expect((await load()).packages.map((p) => p.name)).toEqual(['Starter'])

    await savePackageCategories(db, [{ name: 'Bundles' }])
    expect((await load()).packageCategories.map((c) => c.name)).toEqual([
      'Bundles',
    ])

    await reorderPackages(db, [pack])
    await setPackageActive(db, pack, false)
    expect((await load()).packages).toEqual([])

    await saveSettings(
      db,
      settingsSchema.parse({ ...settingsForm, businessName: 'New name' }),
    )
    expect((await load()).businessName).toBe('New name')
  })

  it('shows a new logo on the next visit', async () => {
    const cache = fakeCache()
    expect((await loadPublicCatalogue(db, { cache })).logoKey).toBeNull()
    const bucket = { put: async () => null, delete: async () => {} }
    const png = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])],
      'logo.png',
      { type: 'image/png' },
    )
    const result = await storeLogo(db, bucket as unknown as R2Bucket, png)
    expect(result.ok).toBe(true)
    const loaded = await loadPublicCatalogue(db, { cache })
    expect(loaded.logoKey).toBe(result.ok ? result.key : null)
  })

  it('does not change the version for a read', async () => {
    const before = await readCatalogueVersion(db)
    await loadPublicCatalogue(db, { cache: fakeCache() })
    expect(await readCatalogueVersion(db)).toBe(before)
  })

  it('skips the cache before the business details exist', async () => {
    await db.delete(schema.settings)
    const cache = fakeCache()
    await addService('Web')
    expect(await readCatalogueVersion(db)).toBeNull()
    expect((await loadPublicCatalogue(db, { cache })).services).toHaveLength(1)
    expect(cache.entries.size).toBe(0)
  })

  it('loads straight from D1 when there is no cache', async () => {
    await addService('Web')
    const catalog = await loadPublicCatalogue(db, { cache: undefined })
    expect(catalog.services).toHaveLength(1)
    expect(createId()).toBeTruthy()
  })
})
