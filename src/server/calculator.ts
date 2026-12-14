import {
  DEFAULT_CALCULATOR_DESCRIPTION,
  DEFAULT_CALCULATOR_TITLE,
  DEFAULT_CURRENCY,
} from '#/lib/settings'
import type { Db } from '#/db'
import type { CalculatorCatalog } from '#/lib/calculator'
import { asc, eq, sql } from 'drizzle-orm'
import { schema } from '#/db'
import type { PackageRow } from './packages'
import { readCatalogueVersion } from './catalogue-version'
import {
  assemblePackages,
  order as packageOrder,
  packageItemColumns,
} from './packages'
import type { ServiceRow } from './services'
import { assembleServices, order as serviceOrder } from './services'

const {
  services,
  serviceCategories,
  serviceOptions,
  serviceOptionGroups,
  serviceDependencies,
  packages,
  packageCategories,
  packageItems,
  settings,
  exchangeRates,
} = schema

type CatalogRows = {
  services: ServiceRow[]
  packages: PackageRow[]
}

/**
 * Active services and packages as the calculator prices them. A package keeps
 * only the items whose service is in `services`.
 */
export function toCatalogEntries({
  services,
  packages,
}: CatalogRows): Pick<CalculatorCatalog, 'services' | 'packages'> {
  const activeIds = new Set(services.map((s) => s.id))
  return {
    packages: packages
      .map((p) => ({
        id: p.id,
        categoryId: p.categoryId,
        name: p.name,
        description: p.description,
        items: p.items
          .filter((i) => activeIds.has(i.serviceId))
          .map((i) => ({
            serviceId: i.serviceId,
            quantity: i.quantity,
            optionIds: i.optionIds,
          })),
      }))
      .filter((p) => p.items.length > 0),
    services: services.map((s) => ({
      id: s.id,
      name: s.name,
      categoryId: s.categoryId,
      description: s.description,
      note: s.note,
      unitLabel: s.unitLabel,
      unitPrice: s.unitPrice,
      pricingMode: s.pricingMode,
      billing: s.billing,
      minQuantity: s.minQuantity,
      maxQuantity: s.maxQuantity,
      quantityStep: s.quantityStep,
      taxable: s.taxable,
      estimatedDaysMin: s.estimatedDaysMin,
      estimatedDaysMax: s.estimatedDaysMax,
      alwaysIncluded: s.alwaysIncluded,
      requires: s.requires.map((r) => r.id).filter((id) => activeIds.has(id)),
      groups: s.groups,
      options: s.options.map((o) => ({ ...o, active: true })),
    })),
  }
}

type LoadedCatalog = CalculatorCatalog & {
  businessName: string
  logoKey: string | null
  pageTitle: string
  pageDescription: string
}

/**
 * The public catalogue in one `db.batch()` round trip. It reads the stored
 * exchange rates and never fetches new ones, because a visitor's request must
 * not wait on another service. The daily job and a settings save refresh them.
 */
export async function loadCalculatorCatalog(db: Db): Promise<LoadedCatalog> {
  const [
    serviceRows,
    categories,
    options,
    groups,
    dependencies,
    packageRows,
    packageCategoryRows,
    packageItemRows,
    [settingsRow],
    rateRows,
  ] = await db.batch([
    db
      .select()
      .from(services)
      .where(eq(services.active, true))
      .orderBy(...serviceOrder),
    db
      .select({ id: serviceCategories.id, name: serviceCategories.name })
      .from(serviceCategories)
      .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.id)),
    db
      .select()
      .from(serviceOptions)
      .where(eq(serviceOptions.active, true))
      .orderBy(sql`${serviceOptions}.rowid`),
    db
      .select()
      .from(serviceOptionGroups)
      .orderBy(asc(serviceOptionGroups.sortOrder), asc(serviceOptionGroups.id)),
    db
      .select()
      .from(serviceDependencies)
      .orderBy(sql`${serviceDependencies}.rowid`),
    db
      .select()
      .from(packages)
      .where(eq(packages.active, true))
      .orderBy(...packageOrder),
    db
      .select({ id: packageCategories.id, name: packageCategories.name })
      .from(packageCategories)
      .orderBy(asc(packageCategories.sortOrder), asc(packageCategories.id)),
    db
      .select(packageItemColumns)
      .from(packageItems)
      .innerJoin(services, eq(services.id, packageItems.serviceId))
      .orderBy(asc(packageItems.sortOrder), asc(packageItems.id)),
    db.select().from(settings).limit(1),
    db.select().from(exchangeRates),
  ])

  // Private services and packages stay out of the public catalog. The quote
  // endpoints validate against this catalog, so they reject private ids too.
  const currency = settingsRow?.currency ?? DEFAULT_CURRENCY
  const approved = new Set(settingsRow?.approvedCurrencies ?? [])
  const rates = Object.fromEntries(
    rateRows
      .filter((r) => r.base === currency && approved.has(r.quote))
      .filter((r) => r.quote !== currency)
      .map((r) => [r.quote, r.rate]),
  )
  const entries = toCatalogEntries({
    services: assembleServices(serviceRows, {
      categories,
      options,
      groups,
      dependencies,
      names: serviceRows,
    }).filter((s) => !s.isPrivate),
    packages: assemblePackages(
      packageRows,
      packageCategoryRows,
      packageItemRows,
    ).filter((p) => !p.isPrivate),
  })

  return {
    businessName: settingsRow?.businessName ?? '',
    logoKey: settingsRow?.logoKey ?? null,
    pageTitle: settingsRow?.calculatorTitle || DEFAULT_CALCULATOR_TITLE,
    pageDescription:
      settingsRow?.calculatorDescription || DEFAULT_CALCULATOR_DESCRIPTION,
    currency,
    rates,
    taxRateBps: settingsRow?.taxRateBps ?? 0,
    categories,
    packageCategories: packageCategoryRows,
    ...entries,
  }
}

export const CATALOGUE_CACHE_SECONDS = 300

/** The part of the Cache API this file uses, so tests can pass a fake. */
export type CatalogueCache = Pick<Cache, 'match' | 'put'>

const defaultCache = (): CatalogueCache | undefined =>
  typeof caches === 'undefined'
    ? undefined
    : (caches as unknown as { default: Cache }).default

/**
 * The public catalogue from the Workers Cache API. The key includes the
 * catalogue version, so a catalogue or settings write makes the old entry
 * unreachable. A warm visit costs one D1 query, the version read. Before the
 * business details exist there is no version, so nothing is cached.
 */
export async function loadPublicCatalogue(
  db: Db,
  {
    cache = defaultCache(),
    version: knownVersion,
  }: { cache?: CatalogueCache; version?: number | null } = {},
): Promise<LoadedCatalog> {
  const version =
    knownVersion !== undefined
      ? knownVersion
      : cache
        ? await readCatalogueVersion(db)
        : null
  if (!cache || version === null) return loadCalculatorCatalog(db)

  const key = new Request(`https://catalogue.internal/calculator/${version}`)
  try {
    const hit = await cache.match(key)
    if (hit) return (await hit.json()) as LoadedCatalog
  } catch (error) {
    console.error('catalogue cache read failed', error)
  }
  const catalog = await loadCalculatorCatalog(db)
  try {
    await cache.put(
      key,
      new Response(JSON.stringify(catalog), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${CATALOGUE_CACHE_SECONDS}`,
        },
      }),
    )
  } catch (error) {
    console.error('catalogue cache write failed', error)
  }
  return catalog
}
