import { asc, eq, inArray, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { Db } from '#/db'
import { schema } from '#/db'
import { createId } from '#/lib/id'
import type { PackageData } from '#/lib/packages'
import { bumpCatalogueVersion } from './catalogue-version'

const { packages, packageCategories, packageItems, services, serviceOptions } =
  schema

export type PackageCategoryRow = { id: string; name: string }

export type PackageRow = {
  id: string
  categoryId: string | null
  categoryName: string | null
  name: string
  description: string
  active: boolean
  isPrivate: boolean
  sortOrder: number
  items: {
    serviceId: string
    serviceName: string
    quantity: number
    optionIds: string[]
  }[]
}

export type SavePackageResult =
  { ok: true; id: string } | { ok: false; errors: Record<string, string> }

export type SavePackageCategoriesResult =
  { ok: true } | { ok: false; errors: Record<string, string> }

export const order = [asc(packages.sortOrder), asc(packages.id)]

const batch = (db: Db, statements: BatchItem<'sqlite'>[]) =>
  db.batch(statements as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])

export async function listPackageCategories(
  db: Db,
): Promise<PackageCategoryRow[]> {
  return db
    .select({ id: packageCategories.id, name: packageCategories.name })
    .from(packageCategories)
    .orderBy(asc(packageCategories.sortOrder), asc(packageCategories.id))
}

type PackageItemRow = {
  packageId: string
  serviceId: string
  serviceName: string
  quantity: number
  optionIds: string[]
}

/** Joins the package rows to their category names and items. */
export function assemblePackages(
  rows: (typeof packages.$inferSelect)[],
  categories: PackageCategoryRow[],
  items: PackageItemRow[],
): PackageRow[] {
  const categoryName = new Map(categories.map((c) => [c.id, c.name]))
  return rows.map((row) => ({
    ...row,
    categoryName: row.categoryId
      ? (categoryName.get(row.categoryId) ?? null)
      : null,
    items: items
      .filter((i) => i.packageId === row.id)
      .map((i) => ({
        serviceId: i.serviceId,
        serviceName: i.serviceName,
        quantity: i.quantity,
        optionIds: i.optionIds,
      })),
  }))
}

export const packageItemColumns = {
  packageId: packageItems.packageId,
  serviceId: packageItems.serviceId,
  serviceName: services.name,
  quantity: packageItems.quantity,
  optionIds: packageItems.optionIds,
}

export async function listPackages(
  db: Db,
  status: 'active' | 'all' = 'all',
): Promise<PackageRow[]> {
  const rows = await db
    .select()
    .from(packages)
    .where(status === 'all' ? undefined : eq(packages.active, true))
    .orderBy(...order)
  if (rows.length === 0) return []

  const categories = await listPackageCategories(db)
  const items = await db
    .select(packageItemColumns)
    .from(packageItems)
    .innerJoin(services, eq(services.id, packageItems.serviceId))
    .where(
      inArray(
        packageItems.packageId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(packageItems.sortOrder), asc(packageItems.id))
  return assemblePackages(rows, categories, items)
}

export async function savePackage(
  db: Db,
  data: PackageData,
): Promise<SavePackageResult> {
  const fail = (key: string, message: string): SavePackageResult => ({
    ok: false,
    errors: { [key]: message },
  })

  const packageId = data.id ?? createId()
  if (data.id) {
    const existing = await db
      .select({ id: packages.id })
      .from(packages)
      .where(eq(packages.id, packageId))
    if (existing.length === 0)
      return fail('form', 'This package no longer exists.')
  }

  if (data.categoryId) {
    const category = await db
      .select({ id: packageCategories.id })
      .from(packageCategories)
      .where(eq(packageCategories.id, data.categoryId))
    if (category.length === 0) {
      return fail('categoryId', 'This category no longer exists.')
    }
  }

  const serviceIds = data.items.map((i) => i.serviceId)
  const found = await db
    .select({ id: services.id })
    .from(services)
    .where(inArray(services.id, serviceIds))
  const knownServices = new Set(found.map((s) => s.id))
  const missing = data.items.findIndex((i) => !knownServices.has(i.serviceId))
  if (missing !== -1) {
    return fail(`items[${missing}].serviceId`, 'This service no longer exists.')
  }

  const options = await db
    .select({ id: serviceOptions.id, serviceId: serviceOptions.serviceId })
    .from(serviceOptions)
    .where(inArray(serviceOptions.serviceId, serviceIds))
  const optionOwner = new Map(options.map((o) => [o.id, o.serviceId]))
  const foreign = data.items.findIndex((i) =>
    i.optionIds.some((id) => optionOwner.get(id) !== i.serviceId),
  )
  if (foreign !== -1) {
    return fail(`items[${foreign}].optionIds`, 'An option was not found.')
  }

  const fields = {
    name: data.name,
    description: data.description,
    categoryId: data.categoryId,
    isPrivate: data.isPrivate,
  }
  await batch(db, [
    data.id
      ? db.update(packages).set(fields).where(eq(packages.id, packageId))
      : db.insert(packages).values({
          id: packageId,
          ...fields,
          sortOrder: sql`(select coalesce(max(${packages.sortOrder}), -1) + 1 from ${packages})`,
        }),
    db.delete(packageItems).where(eq(packageItems.packageId, packageId)),
    ...data.items.map((item, index) =>
      db.insert(packageItems).values({
        packageId,
        serviceId: item.serviceId,
        quantity: item.quantity,
        optionIds: item.optionIds,
        sortOrder: index,
      }),
    ),
    bumpCatalogueVersion(db),
  ])
  return { ok: true, id: packageId }
}

export async function setPackageActive(
  db: Db,
  id: string,
  active: boolean,
): Promise<boolean> {
  const [updated] = await db.batch([
    db
      .update(packages)
      .set({ active })
      .where(eq(packages.id, id))
      .returning({ id: packages.id }),
    bumpCatalogueVersion(
      db,
      sql`exists (select 1 from ${packages} where ${packages.id} = ${id})`,
    ),
  ])
  return updated.length > 0
}

export async function reorderPackages(
  db: Db,
  ids: string[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (new Set(ids).size !== ids.length) {
    return { ok: false, error: 'The list contains a duplicate package.' }
  }
  const all = await db
    .select({ id: packages.id })
    .from(packages)
    .orderBy(...order)
  const known = new Set(all.map((p) => p.id))
  if (ids.some((id) => !known.has(id))) {
    return { ok: false, error: 'A package in the list no longer exists.' }
  }
  const moving = new Set(ids)
  const queue = [...ids]
  const next = all.map((p) => (moving.has(p.id) ? queue.shift()! : p.id))
  await batch(db, [
    ...next.map((id, index) =>
      db.update(packages).set({ sortOrder: index }).where(eq(packages.id, id)),
    ),
    bumpCatalogueVersion(db),
  ])
  return { ok: true }
}

export async function savePackageCategories(
  db: Db,
  categories: { id?: string; name: string }[],
): Promise<SavePackageCategoriesResult> {
  const current = await db.select().from(packageCategories)
  const known = new Set(current.map((c) => c.id))
  const unknown = categories.findIndex((c) => c.id && !known.has(c.id))
  if (unknown !== -1) {
    return {
      ok: false,
      errors: {
        [`categories[${unknown}].name`]: 'This category was not found.',
      },
    }
  }

  const keptIds = new Set(categories.flatMap((c) => (c.id ? [c.id] : [])))
  const removed = current.filter((c) => !keptIds.has(c.id))
  if (removed.length > 0) {
    const used = await db
      .select({ categoryId: packages.categoryId })
      .from(packages)
      .where(
        inArray(
          packages.categoryId,
          removed.map((c) => c.id),
        ),
      )
    const usedIds = new Set(used.map((u) => u.categoryId))
    const blocked = removed.find((c) => usedIds.has(c.id))
    if (blocked) {
      return {
        ok: false,
        errors: {
          form: `"${blocked.name}" still has packages. Move them to another category first.`,
        },
      }
    }
  }

  const statements: BatchItem<'sqlite'>[] = [
    ...(removed.length > 0
      ? [
          db.delete(packageCategories).where(
            inArray(
              packageCategories.id,
              removed.map((c) => c.id),
            ),
          ),
        ]
      : []),
    ...categories.map((c, index) =>
      c.id
        ? db
            .update(packageCategories)
            .set({ name: c.name, sortOrder: index })
            .where(eq(packageCategories.id, c.id))
        : db
            .insert(packageCategories)
            .values({ name: c.name, sortOrder: index }),
    ),
  ]
  if (statements.length > 0) {
    await batch(db, [...statements, bumpCatalogueVersion(db)])
  }
  return { ok: true }
}
