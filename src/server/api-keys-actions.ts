import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { createDb } from '#/db'
import {
  createApiKeySchema,
  revokeApiKeySchema,
  updateApiKeySchema,
} from '#/lib/api-keys'
import { dottedPath, fieldErrors } from '#/lib/field-errors'
import { requireAdmin } from './admin-middleware'
import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  updateApiKeyPermissions,
} from './api-keys'

export type CreateApiKeyResult =
  { ok: true; key: string } | { ok: false; errors: Record<string, string> }

export const getApiKeys = createServerFn()
  .middleware([requireAdmin])
  .handler(() => listApiKeys(createDb(env.DB)))

export const createApiKeyAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .middleware([requireAdmin])
  .handler(async ({ data }): Promise<CreateApiKeyResult> => {
    const parsed = createApiKeySchema.safeParse(data)
    if (!parsed.success) {
      return { ok: false, errors: fieldErrors(parsed.error, dottedPath) }
    }
    const { key } = await createApiKey(createDb(env.DB), parsed.data)
    return { ok: true, key }
  })

export const updateApiKeyPermissionsAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => updateApiKeySchema.parse(input))
  .middleware([requireAdmin])
  .handler(async ({ data }) => ({
    ok: await updateApiKeyPermissions(
      createDb(env.DB),
      data.id,
      data.permissions,
    ),
  }))

export const revokeApiKeyAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => revokeApiKeySchema.parse(input))
  .middleware([requireAdmin])
  .handler(async ({ data }) => ({
    ok: await revokeApiKey(createDb(env.DB), data.id, new Date()),
  }))
