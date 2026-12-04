import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { hashApiKey, noPermissions, readAllButSettings } from '#/lib/api-keys'
import { isCuid } from '#/lib/id'
import {
  authenticateApiKey,
  createApiKey,
  listApiKeys,
  revokeApiKey,
  updateApiKeyPermissions,
} from './api-keys'

let db: Db
let d1: D1Database
let dispose: () => Promise<void>

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(test.d1)
  dispose = test.dispose
})

afterAll(() => dispose())

beforeEach(async () => {
  await db.delete(schema.apiKeys)
})

const create = (permissions = noPermissions) =>
  createApiKey(db, { name: 'Laptop', permissions })

const rawRow = () =>
  d1.prepare('select * from api_keys').first<Record<string, unknown>>()

const at = (time: string) => new Date(`2026-12-04T${time}Z`)

describe('storing keys', () => {
  it('keeps the hash and prefix, never the key', async () => {
    const { id, key } = await create()
    expect(isCuid(id)).toBe(true)
    const row = await rawRow()
    expect(row).toMatchObject({
      id,
      name: 'Laptop',
      key_hash: await hashApiKey(key),
      prefix: key.slice(0, 11),
      last_used_at: null,
      revoked_at: null,
    })
    expect(JSON.stringify(row)).not.toContain(key)
    expect(JSON.stringify(row)).not.toContain(key.slice(11))
  })

  it('lists keys without the hash', async () => {
    const { id, key } = await create(readAllButSettings)
    const rows = await listApiKeys(db)
    expect(rows).toEqual([
      {
        id,
        name: 'Laptop',
        prefix: key.slice(0, 11),
        permissions: readAllButSettings,
        createdAt: expect.any(String),
        lastUsedAt: null,
        revokedAt: null,
      },
    ])
  })
})

describe('authenticating', () => {
  it('returns the id, name and permissions only', async () => {
    const { id, key } = await create(readAllButSettings)
    expect(
      await authenticateApiKey(db, `Bearer ${key}`, at('10:00:00')),
    ).toEqual({ id, name: 'Laptop', permissions: readAllButSettings })
  })

  it('returns null for a missing, malformed or unknown key', async () => {
    const { key } = await create()
    const other = `qf_${'A'.repeat(43)}`
    for (const header of [null, key, 'Bearer nope', `Bearer ${other}`]) {
      expect(await authenticateApiKey(db, header, at('10:00:00'))).toBeNull()
    }
    expect((await rawRow())?.last_used_at).toBeNull()
  })

  it('writes last_used_at at most once an hour', async () => {
    const { key } = await create()
    const use = (time: string) =>
      authenticateApiKey(db, `Bearer ${key}`, at(time))
    const lastUsed = async () => (await rawRow())?.last_used_at

    await use('10:00:00')
    expect(await lastUsed()).toBe('2026-12-04T10:00:00.000Z')
    await use('10:59:59.999')
    expect(await lastUsed()).toBe('2026-12-04T10:00:00.000Z')
    await use('11:00:00')
    expect(await lastUsed()).toBe('2026-12-04T11:00:00.000Z')
  })

  it('grants nothing when the stored permissions do not validate', async () => {
    const { key } = await create(readAllButSettings)
    await d1.prepare(`update api_keys set permissions = '{"clients":1}'`).run()
    const caller = await authenticateApiKey(db, `Bearer ${key}`, at('10:00:00'))
    expect(caller?.permissions).toEqual(noPermissions)
  })
})

describe('editing permissions', () => {
  it('applies from the next request', async () => {
    const { id, key } = await create()
    expect(await updateApiKeyPermissions(db, id, readAllButSettings)).toBe(true)
    const caller = await authenticateApiKey(db, `Bearer ${key}`, at('10:00:00'))
    expect(caller?.permissions).toEqual(readAllButSettings)
  })

  it('returns false for an unknown key', async () => {
    expect(await updateApiKeyPermissions(db, 'missing', noPermissions)).toBe(
      false,
    )
  })
})

describe('revoking', () => {
  it('stops the key and keeps the row', async () => {
    const { id, key } = await create()
    const other = await create()
    expect(await revokeApiKey(db, id, at('10:00:00'))).toBe(true)
    expect(
      await authenticateApiKey(db, `Bearer ${key}`, at('10:00:01')),
    ).toBeNull()
    expect(
      await authenticateApiKey(db, `Bearer ${other.key}`, at('10:00:01')),
    ).not.toBeNull()
    expect((await listApiKeys(db)).find((row) => row.id === id)).toMatchObject({
      revokedAt: '2026-12-04T10:00:00.000Z',
    })
  })

  it('cannot be repeated or followed by an edit', async () => {
    const { id } = await create()
    await revokeApiKey(db, id, at('10:00:00'))
    expect(await revokeApiKey(db, id, at('11:00:00'))).toBe(false)
    expect(await updateApiKeyPermissions(db, id, readAllButSettings)).toBe(
      false,
    )
    expect((await listApiKeys(db))[0]).toMatchObject({
      permissions: noPermissions,
      revokedAt: '2026-12-04T10:00:00.000Z',
    })
    expect(await revokeApiKey(db, 'missing', at('10:00:00'))).toBe(false)
  })
})
