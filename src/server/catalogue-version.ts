import { and, eq, sql, type SQL } from 'drizzle-orm'
import type { Db } from '#/db'
import { schema } from '#/db'

const { settings } = schema

/**
 * Adds 1 to the catalogue version. Put it in the same batch as the write that
 * changes the catalogue, so a cached copy is never served after that write.
 * `when` limits the bump to a write that found its row.
 */
export const bumpCatalogueVersion = (db: Db, when?: SQL) =>
  db
    .update(settings)
    .set({ catalogueVersion: sql`${settings.catalogueVersion} + 1` })
    .where(when ? and(eq(settings.id, 'main'), when) : eq(settings.id, 'main'))

/** The current version, or null before the business details exist. */
export async function readCatalogueVersion(db: Db): Promise<number | null> {
  const [row] = await db
    .select({ version: settings.catalogueVersion })
    .from(settings)
    .where(eq(settings.id, 'main'))
  return row?.version ?? null
}
