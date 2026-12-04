import type { Client } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { noPermissions, type ApiPermissions } from '#/lib/api-keys'
import { createId } from '#/lib/id'
import { createApiKey } from '#/server/api-keys'
import { listPackages } from '#/server/packages'
import { listServices } from '#/server/services'
import { TOOLS } from './server'
import { mcpTestClient, ORIGIN, toolNames } from './test-client'

let db: Db
let d1: D1Database
let dispose: () => Promise<void>
let client: Client
let key: string

const { connect, call } = mcpTestClient(() => d1)

const CATALOGUE_WRITES = [
  'create_package',
  'create_service',
  'import_catalog',
  'reorder_packages',
  'reorder_services',
  'save_package_categories',
  'save_service_categories',
  'set_package_active',
  'set_service_active',
  'update_package',
  'update_service',
]

const SECRET = 'SECRET-BANK-NUMBER'
let outputs = ''

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(d1)
  dispose = test.dispose
})

afterAll(() => dispose())

const tables = [
  schema.mcpWrites,
  schema.apiKeys,
  schema.packageItems,
  schema.packages,
  schema.packageCategories,
  schema.serviceDependencies,
  schema.serviceOptions,
  schema.serviceOptionGroups,
  schema.services,
  schema.serviceCategories,
  schema.settings,
]

const only = (patch: Partial<ApiPermissions>) => ({
  ...noPermissions,
  ...patch,
})

beforeEach(async () => {
  for (const table of tables) await db.delete(table)
  await db.insert(schema.settings).values({
    id: 'main',
    businessName: 'Studio',
    currency: 'LKR',
    bankAccountNumber: SECRET,
    paymentInstructions: SECRET,
  })
  key = (
    await createApiKey(db, {
      name: 'Catalogue',
      permissions: only({ catalogue: 'write' }),
    })
  ).key
  client = await connect(key)
})

const writes = () => db.select().from(schema.mcpWrites)

/** Runs a tool that must succeed and leave exactly one row. */
async function wrote(name: string, args: Record<string, unknown>) {
  const before = (await writes()).length
  const result = await call(client, name, args)
  expect(result.text).not.toMatch(/Something went wrong/)
  expect(result.isError).toBe(false)
  const rows = await writes()
  expect(rows).toHaveLength(before + 1)
  expect(rows.map((row) => row.tool)).toContain(name)
  outputs += result.text
  return result.data
}

const snapshot = async () =>
  JSON.stringify(
    await Promise.all(
      tables
        .filter((table) => table !== schema.apiKeys)
        .map((table) => db.select().from(table)),
    ),
  )

/** Runs a tool that must fail, change nothing and leave no row. */
async function failed(
  name: string,
  args: Record<string, unknown>,
  message: RegExp,
) {
  const before = await snapshot()
  const result = await call(client, name, args)
  expect(result.isError).toBe(true)
  expect(result.text).toMatch(message)
  expect(result.text).not.toMatch(/Something went wrong/)
  expect(await snapshot()).toBe(before)
}

const service = async (id: string) =>
  (await listServices(db, 'all')).find((s) => s.id === id)!

const fullService = {
  name: 'Web page',
  unitPrice: '100.00',
  unitLabel: 'page',
  description: 'One page',
  maxQuantity: 10,
  estimatedDaysMin: 0.5,
  estimatedDaysMax: 2,
  groups: [{ name: 'Speed', selection: 'single', required: false }],
  options: [
    {
      name: 'Rush',
      modifierType: 'percent',
      modifierValue: '25',
      group: 'Speed',
    },
    { name: 'SEO', modifierType: 'flat', modifierValue: '15.50', group: '' },
  ],
}

const addService = async (values: Record<string, unknown> = {}) =>
  (await wrote('create_service', { ...fullService, ...values })).service

describe('registration', () => {
  it('lists no catalogue write without write on the catalogue', async () => {
    const everythingElse: ApiPermissions = {
      clients: 'write',
      invoices: 'write',
      quotes: 'write',
      recurring: 'write',
      leads: 'write',
      catalogue: 'none',
    }
    for (const catalogue of ['none', 'read'] as const) {
      const made = await createApiKey(db, {
        name: catalogue,
        permissions: { ...everythingElse, catalogue },
      })
      const names = await toolNames(await connect(made.key))
      expect(names.filter((n) => CATALOGUE_WRITES.includes(n))).toEqual([])
    }
    const none = await createApiKey(db, {
      name: 'No catalogue',
      permissions: everythingElse,
    })
    const catalogueTools = TOOLS.filter(
      (tool) =>
        'all' in tool.needs &&
        tool.needs.all.some(([area]) => area === 'catalogue'),
    ).map((tool) => tool.name)
    const names = await toolNames(await connect(none.key))
    expect(catalogueTools.length).toBeGreaterThan(CATALOGUE_WRITES.length)
    expect(names.filter((n) => catalogueTools.includes(n))).toEqual([])
  })

  it('lists every catalogue write with write', async () => {
    const names = await toolNames(client)
    expect(names).toEqual(expect.arrayContaining(CATALOGUE_WRITES))
  })
})

describe('services', () => {
  it('create_service saves options, groups and money in minor units', async () => {
    const made = await addService()
    expect(made.unitPrice.amount).toBe(10_000)
    expect(made.adminUrl).toBe(`${ORIGIN}/admin/services`)
    expect(made.options).toMatchObject([
      { name: 'Rush', percent: '25', groupId: made.optionGroups[0].id },
      { name: 'SEO', amount: { amount: 1550 }, groupId: null },
    ])
    expect((await writes())[0].targetId).toBe(made.id)
  })

  it('create_service refuses bad input and unknown references', async () => {
    await failed('create_service', { name: 'No price' }, /unitPrice/)
    await failed(
      'create_service',
      { name: 'A', unitPrice: '1', categoryId: createId() },
      /category no longer exists/,
    )
    await failed(
      'create_service',
      { name: 'A', unitPrice: '1', requires: [createId()] },
      /required service no longer exists/,
    )
    await failed(
      'create_service',
      { name: 'A', unitPrice: '1', isPrivate: true, alwaysIncluded: true },
      /private service cannot be always included/,
    )
  })

  it('update_service keeps everything that was not sent', async () => {
    const base = await addService({ name: 'Base', options: [], groups: [] })
    const made = await addService({ requires: [base.id] })
    const before = await service(made.id)

    const changed = await wrote('update_service', {
      id: made.id,
      unitPrice: '120',
    })
    expect(changed.service.unitPrice.amount).toBe(12_000)
    expect(await service(made.id)).toEqual({ ...before, unitPrice: 12_000 })
  })

  it('update_service clears a nullable number', async () => {
    const made = await addService()
    const changed = await wrote('update_service', {
      id: made.id,
      maxQuantity: null,
      estimatedDaysMin: null,
    })
    expect(changed.service).toMatchObject({
      maxQuantity: null,
      estimatedDaysMin: null,
      estimatedDaysMax: 2,
    })
  })

  it('update_service keeps options grouped when a group is renamed', async () => {
    const made = await addService()
    const [group] = made.optionGroups
    const changed = await wrote('update_service', {
      id: made.id,
      groups: [
        {
          id: group.id,
          name: 'Turnaround',
          selection: 'single',
          required: false,
        },
      ],
    })
    expect(changed.service.options).toMatchObject([
      { id: made.options[0].id, groupId: group.id },
      { id: made.options[1].id, groupId: null },
    ])
  })

  it('update_service replaces the options when they are sent', async () => {
    const made = await addService()
    const [rush] = made.options
    const changed = await wrote('update_service', {
      id: made.id,
      options: [
        {
          id: rush.id,
          name: 'Rush',
          modifierType: 'percent',
          modifierValue: '30',
          group: 'Speed',
        },
      ],
    })
    expect(changed.service.options).toMatchObject([
      { id: rush.id, percent: '30' },
    ])
  })

  it('update_service refuses a missing ID, bad input and a loop', async () => {
    await failed(
      'update_service',
      { id: createId(), name: 'A' },
      /Service not found/,
    )
    const a = await addService({ name: 'A' })
    const b = await addService({ name: 'B', requires: [a.id] })
    await failed('update_service', { id: a.id, unitPrice: 'free' }, /unitPrice/)
    await failed('update_service', { id: a.id, requires: [b.id] }, /loop/)
  })

  it('set_service_active archives and restores', async () => {
    const made = await addService()
    const off = await wrote('set_service_active', {
      id: made.id,
      active: false,
    })
    expect(off.service.active).toBe(false)
    const on = await wrote('set_service_active', { id: made.id, active: true })
    expect(on.service.active).toBe(true)
    await failed(
      'set_service_active',
      { id: createId(), active: false },
      /Service not found/,
    )
    await failed('set_service_active', { id: made.id }, /active/)
  })

  it('reorder_services moves only the services sent', async () => {
    const [a, b, c] = [
      await addService({ name: 'A' }),
      await addService({ name: 'B' }),
      await addService({ name: 'C' }),
    ]
    const result = await wrote('reorder_services', { ids: [c.id, a.id] })
    expect(result.services.map((s: { id: string }) => s.id)).toEqual([
      c.id,
      b.id,
      a.id,
    ])
    await failed('reorder_services', { ids: [a.id, a.id] }, /duplicate/)
    await failed('reorder_services', { ids: [createId()] }, /no longer exists/)
    await failed('reorder_services', { ids: [] }, /ids/)
  })

  it('save_service_categories replaces the list', async () => {
    const first = await wrote('save_service_categories', {
      categories: [{ name: 'Design' }, { name: 'Hosting' }],
    })
    const [design, hosting] = first.categories
    expect(design.adminUrl).toBe(`${ORIGIN}/admin/services`)
    const next = await wrote('save_service_categories', {
      categories: [{ id: hosting.id, name: 'Care' }],
    })
    expect(next.categories).toMatchObject([{ id: hosting.id, name: 'Care' }])
    expect((await writes()).at(-1)!.targetId).toContain(design.id)

    await addService({ categoryId: hosting.id })
    await failed(
      'save_service_categories',
      { categories: [] },
      /still has services/,
    )
    await failed(
      'save_service_categories',
      { categories: [{ name: 'A' }, { name: 'a' }] },
      /must be different/,
    )
    await failed(
      'save_service_categories',
      { categories: [{ id: createId(), name: 'A' }] },
      /not found/,
    )
  })
})

describe('packages', () => {
  const addPackage = async () => {
    const made = await addService()
    const items = [
      { serviceId: made.id, quantity: 2, optionIds: [made.options[0].id] },
    ]
    const result = await wrote('create_package', {
      name: 'Starter',
      description: 'A start',
      items,
    })
    return { service: made, items, pkg: result.package }
  }

  it('create_package saves its items', async () => {
    const { items, pkg } = await addPackage()
    expect(pkg).toMatchObject({
      name: 'Starter',
      adminUrl: `${ORIGIN}/admin/packages`,
      items,
    })
  })

  it('create_package refuses bad input and unknown references', async () => {
    const { service: made } = await addPackage()
    await failed('create_package', { name: 'Empty', items: [] }, /at least one/)
    await failed(
      'create_package',
      { name: 'A', items: [{ serviceId: createId(), quantity: 1 }] },
      /service no longer exists/,
    )
    await failed(
      'create_package',
      {
        name: 'A',
        items: [{ serviceId: made.id, quantity: 1, optionIds: [createId()] }],
      },
      /option was not found/,
    )
  })

  it('update_package keeps everything that was not sent', async () => {
    const { pkg } = await addPackage()
    const [before] = await listPackages(db, 'all')
    await wrote('update_package', { id: pkg.id, name: 'Basic' })
    const [after] = await listPackages(db, 'all')
    expect(after).toEqual({ ...before, name: 'Basic' })

    await failed(
      'update_package',
      { id: createId(), name: 'A' },
      /Package not found/,
    )
    await failed('update_package', { id: pkg.id, name: '' }, /name/)
    await failed(
      'update_package',
      { id: pkg.id, categoryId: createId() },
      /category no longer exists/,
    )
  })

  it('set_package_active archives and restores', async () => {
    const { pkg } = await addPackage()
    const off = await wrote('set_package_active', {
      id: pkg.id,
      active: false,
    })
    expect(off.package.active).toBe(false)
    await wrote('set_package_active', { id: pkg.id, active: true })
    await failed(
      'set_package_active',
      { id: createId(), active: true },
      /Package not found/,
    )
    await failed('set_package_active', { active: true }, /id/)
  })

  it('reorder_packages changes the order', async () => {
    const { pkg, items } = await addPackage()
    const second = (await wrote('create_package', { name: 'Pro', items }))
      .package
    const result = await wrote('reorder_packages', {
      ids: [second.id, pkg.id],
    })
    expect(result.packages.map((p: { id: string }) => p.id)).toEqual([
      second.id,
      pkg.id,
    ])
    await failed('reorder_packages', { ids: [pkg.id, pkg.id] }, /duplicate/)
    await failed('reorder_packages', { ids: [createId()] }, /no longer exists/)
    await failed('reorder_packages', { ids: [] }, /ids/)
  })

  it('save_package_categories replaces the list', async () => {
    const first = await wrote('save_package_categories', {
      categories: [{ name: 'Sites' }],
    })
    const [sites] = first.categories
    const { pkg } = await addPackage()
    await wrote('update_package', { id: pkg.id, categoryId: sites.id })
    await failed(
      'save_package_categories',
      { categories: [] },
      /still has packages/,
    )
    await failed(
      'save_package_categories',
      { categories: [{ name: ' ' }] },
      /name is required/,
    )
  })
})

describe('import_catalog', () => {
  const catalog = {
    services: [
      {
        name: 'Setup',
        price: '100.00',
        category: 'Content',
        options: [{ name: 'Rush', type: 'percent', value: '25' }],
      },
      { name: 'Page', price: '60', requires: ['Setup'] },
    ],
    packages: [
      {
        name: 'Starter',
        category: 'Sites',
        items: [{ service: 'Setup', options: ['Rush'] }],
      },
    ],
  }

  it('only reports unless dryRun is false', async () => {
    for (const args of [catalog, { ...catalog, dryRun: true }]) {
      const before = await snapshot()
      const result = await call(client, 'import_catalog', args)
      expect(result.isError).toBe(false)
      expect(result.data.dryRun).toBe(true)
      expect(
        result.data.services.created.map((s: { name: string }) => s.name),
      ).toEqual(['Setup', 'Page'])
      expect(result.data.services.created[0].id).toBeUndefined()
      expect(await snapshot()).toBe(before)
    }
  })

  it('writes once, then skips what exists', async () => {
    const result = await wrote('import_catalog', { ...catalog, dryRun: false })
    const services = await listServices(db, 'all')
    const [pkg] = await listPackages(db, 'all')
    expect(services.map((s) => s.name)).toEqual(['Setup', 'Page'])
    expect(services[0].unitPrice).toBe(10_000)
    expect(result.services.created.map((s: { id: string }) => s.id)).toEqual(
      services.map((s) => s.id),
    )
    const { targetId } = (await writes())[0]
    for (const id of [...services.map((s) => s.id), pkg.id]) {
      expect(targetId).toContain(id)
    }

    const before = await snapshot()
    const again = await call(client, 'import_catalog', {
      ...catalog,
      dryRun: false,
    })
    expect(again.data.services.created).toEqual([])
    expect(again.data.services.skipped).toHaveLength(2)
    expect(await snapshot()).toBe(before)
  })

  it('refuses a bad catalogue and writes nothing', async () => {
    await failed(
      'import_catalog',
      {
        dryRun: false,
        services: [{ name: 'A', price: '1', requires: ['Missing'] }],
      },
      /not in the file or the database/,
    )
    await failed(
      'import_catalog',
      { dryRun: false, services: [{ name: 'A', price: 'free' }] },
      /unitPrice/,
    )
    await failed('import_catalog', { dryRun: false, services: [] }, /services/)
    const services = [{ name: 'A', price: '1' }]
    await failed(
      'import_catalog',
      { dryRun: false, services, categories: ['x'.repeat(81)] },
      /80 characters/,
    )
    await failed(
      'import_catalog',
      {
        dryRun: false,
        services,
        packageCategories: Array.from({ length: 51 }, (_, i) => `C${i}`),
      },
      /At most 50 categories/,
    )
  })
})

describe('catalogue write results', () => {
  it('never carry a bank detail or storage key', () => {
    expect(outputs.length).toBeGreaterThan(0)
    expect(outputs).not.toContain(SECRET)
    expect(outputs).not.toMatch(/bank|paymentInstructions/i)
  })
})
