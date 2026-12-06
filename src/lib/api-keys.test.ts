import { describe, expect, it } from 'vitest'
import {
  API_AREAS,
  API_KEY_PREFIX_LENGTH,
  apiKeyPrefix,
  apiPermissionsSchema,
  createApiKeySchema,
  generateApiKey,
  hasPermission,
  hashApiKey,
  noPermissions,
  parseBearerKey,
  parsePermissions,
  readEverything,
} from './api-keys'

describe('generating keys', () => {
  it('makes qf_ plus 32 random bytes in base64url', () => {
    const key = generateApiKey()
    expect(key).toMatch(/^qf_[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(key.slice(3), 'base64url')).toHaveLength(32)
    expect(generateApiKey()).not.toBe(key)
  })

  it('takes an 11 character display prefix', () => {
    const key = generateApiKey()
    expect(apiKeyPrefix(key)).toHaveLength(API_KEY_PREFIX_LENGTH)
    expect(API_KEY_PREFIX_LENGTH).toBe(11)
    expect(key.startsWith(apiKeyPrefix(key))).toBe(true)
  })

  it('hashes to hex SHA-256', async () => {
    expect(await hashApiKey('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})

describe('parsing the Authorization header', () => {
  const key = generateApiKey()

  it('reads a bearer key, whatever the case of the scheme', () => {
    expect(parseBearerKey(`Bearer ${key}`)).toBe(key)
    expect(parseBearerKey(`bearer ${key}`)).toBe(key)
  })

  it.each([
    null,
    undefined,
    '',
    key,
    `Basic ${key}`,
    'Bearer ',
    'Bearer qf_short',
    `Bearer ${key}x`,
    `Bearer ${key.slice(0, -1)}`,
    `Bearer xx_${key.slice(3)}`,
    `Bearer ${key} extra`,
  ])('rejects %j', (header) => {
    expect(parseBearerKey(header)).toBeNull()
  })
})

describe('permissions', () => {
  it('starts with every area at none', () => {
    expect(Object.keys(noPermissions)).toEqual([...API_AREAS])
    for (const area of API_AREAS) {
      expect(hasPermission(noPermissions, area, 'read')).toBe(false)
      expect(hasPermission(noPermissions, area, 'write')).toBe(false)
    }
  })

  it('includes read in write', () => {
    const permissions = {
      ...noPermissions,
      clients: 'write' as const,
      invoices: 'read' as const,
    }
    expect(hasPermission(permissions, 'clients', 'read')).toBe(true)
    expect(hasPermission(permissions, 'clients', 'write')).toBe(true)
    expect(hasPermission(permissions, 'invoices', 'read')).toBe(true)
    expect(hasPermission(permissions, 'invoices', 'write')).toBe(false)
    expect(hasPermission(permissions, 'quotes', 'read')).toBe(false)
  })

  it('reads every area in the preset', () => {
    for (const area of API_AREAS) {
      expect(readEverything[area]).toBe('read')
    }
  })

  it('has no settings area, and ignores one stored earlier', () => {
    expect(API_AREAS).not.toContain('settings')
    const stored = { ...readEverything, settings: 'write' }
    expect(parsePermissions(stored)).toEqual(readEverything)
    expect(apiPermissionsSchema.safeParse(stored).success).toBe(false)
  })

  it('requires every area and rejects unknown ones and levels', () => {
    const missing: Record<string, string> = { ...noPermissions }
    delete missing.catalogue
    for (const value of [
      missing,
      { ...noPermissions, approvals: 'read' },
      { ...noPermissions, clients: 'admin' },
    ]) {
      expect(apiPermissionsSchema.safeParse(value).success).toBe(false)
      expect(parsePermissions(value)).toEqual(noPermissions)
    }
    expect(parsePermissions(readEverything)).toEqual(readEverything)
    expect(parsePermissions(null)).toEqual(noPermissions)
  })

  it('requires a trimmed name', () => {
    const parse = (name: string) =>
      createApiKeySchema.safeParse({ name, permissions: noPermissions })
    expect(parse('  ').success).toBe(false)
    expect(parse('x'.repeat(61)).success).toBe(false)
    expect(parse(' Laptop ').data?.name).toBe('Laptop')
  })
})
