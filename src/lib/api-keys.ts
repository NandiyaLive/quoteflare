import { z } from 'zod'
import { base64urlEncode } from './web-push'

export const API_AREAS = [
  'clients',
  'invoices',
  'quotes',
  'recurring',
  'leads',
  'catalogue',
] as const

export const API_LEVELS = ['none', 'read', 'write'] as const

export type ApiArea = (typeof API_AREAS)[number]
export type ApiLevel = (typeof API_LEVELS)[number]

const level = z.enum(API_LEVELS)

export const apiPermissionsSchema = z.strictObject({
  clients: level,
  invoices: level,
  quotes: level,
  recurring: level,
  leads: level,
  catalogue: level,
} satisfies Record<ApiArea, typeof level>)

export type ApiPermissions = z.infer<typeof apiPermissionsSchema>

export const noPermissions: ApiPermissions = {
  clients: 'none',
  invoices: 'none',
  quotes: 'none',
  recurring: 'none',
  leads: 'none',
  catalogue: 'none',
}

export const readEverything: ApiPermissions = {
  clients: 'read',
  invoices: 'read',
  quotes: 'read',
  recurring: 'read',
  leads: 'read',
  catalogue: 'read',
}

export const writeEverything: ApiPermissions = {
  clients: 'write',
  invoices: 'write',
  quotes: 'write',
  recurring: 'write',
  leads: 'write',
  catalogue: 'write',
}

// Keys stored before settings left MCP still carry a `settings` level.
const withoutRetiredAreas = (value: unknown) => {
  if (typeof value !== 'object' || value === null) return value
  const areas: Record<string, unknown> = { ...value }
  delete areas.settings
  return areas
}

/** Reads stored permissions. Anything that does not validate grants nothing. */
export function parsePermissions(value: unknown): ApiPermissions {
  const parsed = apiPermissionsSchema.safeParse(withoutRetiredAreas(value))
  return parsed.success ? parsed.data : { ...noPermissions }
}

/** Write includes read. */
export function hasPermission(
  permissions: ApiPermissions,
  area: ApiArea,
  needed: Exclude<ApiLevel, 'none'>,
) {
  return API_LEVELS.indexOf(permissions[area]) >= API_LEVELS.indexOf(needed)
}

const KEY_START = 'qf_'
const KEY_BYTES = 32
// 32 bytes are 43 base64url characters without padding.
const KEY_PATTERN = /^qf_[A-Za-z0-9_-]{43}$/
export const API_KEY_PREFIX_LENGTH = 11

export const generateApiKey = () =>
  KEY_START + base64urlEncode(crypto.getRandomValues(new Uint8Array(KEY_BYTES)))

export const apiKeyPrefix = (key: string) => key.slice(0, API_KEY_PREFIX_LENGTH)

/** The key in an `Authorization: Bearer` header, or null if there is none. */
export function parseBearerKey(header: string | null | undefined) {
  const match = /^Bearer +(\S+) *$/i.exec(header ?? '')
  return match && KEY_PATTERN.test(match[1]) ? match[1] : null
}

/** Hex SHA-256. Keys are 256 random bits, so no salt or slow hash is needed. */
export async function hashApiKey(key: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(key),
  )
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}

const keyId = z.string().min(1).max(64)

export const createApiKeySchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(60, 'Name must be 60 characters or fewer'),
  permissions: apiPermissionsSchema,
})

export type CreateApiKeyValues = z.infer<typeof createApiKeySchema>

export const updateApiKeySchema = z.strictObject({
  id: keyId,
  permissions: apiPermissionsSchema,
})

export const revokeApiKeySchema = z.strictObject({ id: keyId })
