import { and, desc, eq, isNull } from 'drizzle-orm'
import type { Db } from '#/db'
import { schema } from '#/db'
import {
  apiKeyPrefix,
  generateApiKey,
  hashApiKey,
  parseBearerKey,
  parsePermissions,
  type ApiPermissions,
  type CreateApiKeyValues,
} from '#/lib/api-keys'
import { createId } from '#/lib/id'

const { apiKeys } = schema

const LAST_USED_INTERVAL_MS = 60 * 60 * 1000

/** Returns the full key. Only its hash and prefix are stored. */
export async function createApiKey(db: Db, values: CreateApiKeyValues) {
  const id = createId()
  const key = generateApiKey()
  await db.insert(apiKeys).values({
    id,
    name: values.name,
    keyHash: await hashApiKey(key),
    prefix: apiKeyPrefix(key),
    permissions: values.permissions,
  })
  return { id, key }
}

/** Every key, revoked ones included, newest first. Never selects the hash. */
export async function listApiKeys(db: Db) {
  const rows = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      prefix: apiKeys.prefix,
      permissions: apiKeys.permissions,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id))
  return rows.map((row) => ({
    ...row,
    permissions: parsePermissions(row.permissions),
  }))
}

export type ApiKeyRow = Awaited<ReturnType<typeof listApiKeys>>[number]

/** False when the key does not exist or is revoked. */
export async function updateApiKeyPermissions(
  db: Db,
  id: string,
  permissions: ApiPermissions,
) {
  const updated = await db
    .update(apiKeys)
    .set({ permissions })
    .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
    .returning({ id: apiKeys.id })
  return updated.length > 0
}

/** False when the key does not exist or was already revoked. */
export async function revokeApiKey(db: Db, id: string, now: Date) {
  const updated = await db
    .update(apiKeys)
    .set({ revokedAt: now.toISOString() })
    .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
    .returning({ id: apiKeys.id })
  return updated.length > 0
}

/**
 * The caller behind an `Authorization` header, or null. Reads the row on every
 * call, so a revoke or a permission change applies to the next request.
 */
export async function authenticateApiKey(
  db: Db,
  header: string | null | undefined,
  now: Date,
) {
  const key = parseBearerKey(header)
  if (!key) return null
  const [row] = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      permissions: apiKeys.permissions,
      lastUsedAt: apiKeys.lastUsedAt,
    })
    .from(apiKeys)
    .where(
      and(
        eq(apiKeys.keyHash, await hashApiKey(key)),
        isNull(apiKeys.revokedAt),
      ),
    )
    .limit(1)
  if (!row) return null

  const stale =
    !row.lastUsedAt ||
    now.getTime() - Date.parse(row.lastUsedAt) >= LAST_USED_INTERVAL_MS
  if (stale) {
    await db
      .update(apiKeys)
      .set({ lastUsedAt: now.toISOString() })
      .where(eq(apiKeys.id, row.id))
  }

  return {
    id: row.id,
    name: row.name,
    permissions: parsePermissions(row.permissions),
  }
}

/**
 * A key as a caller, by ID, or null when it is missing or revoked. Approving
 * a request acts as the key that made it.
 */
export async function findApiKeyCaller(db: Db, id: string) {
  const [row] = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      permissions: apiKeys.permissions,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
    .limit(1)
  return row ? { ...row, permissions: parsePermissions(row.permissions) } : null
}
