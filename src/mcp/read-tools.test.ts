import { localToday } from '#/lib/leads'
import type { Client } from '@modelcontextprotocol/client'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import {
  noPermissions,
  readEverything,
  type ApiPermissions,
} from '#/lib/api-keys'
import { createId } from '#/lib/id'
import { addDays } from '#/lib/invoices'
import { totalsFor, type PricedLine } from '#/lib/pricing'
import { createApiKey } from '#/server/api-keys'
import { mcpTestClient, ORIGIN } from './test-client'

let db: Db
let d1: D1Database
let dispose: () => Promise<void>

const { connect, call } = mcpTestClient(() => d1)

const today = localToday(new Date(), 'Asia/Colombo')
const daysAgo = (days: number) => addDays(today, -days)

const ids = {
  acme: createId(),
  birch: createId(),
  cedar: createId(),
  lateSent: createId(),
  quote: createId(),
  schedule: createId(),
  lead: createId(),
  dueLead: createId(),
  category: createId(),
  design: createId(),
  hosting: createId(),
  group: createId(),
  flat: createId(),
  percent: createId(),
  pkg: createId(),
}

const line = (
  name: string,
  billing: PricedLine['billing'],
  amount: number,
): PricedLine => ({
  serviceId: name,
  name,
  billing,
  quantity: 1,
  unitPrice: amount,
  baseAmount: amount,
  options: [],
  amount,
  taxable: true,
})

async function addInvoice(
  clientId: string,
  number: string,
  status: 'draft' | 'sent' | 'paid' | 'overdue' | 'void',
  dueDate: string,
  id = createId(),
) {
  await db.insert(schema.invoices).values({
    id,
    number,
    clientId,
    status,
    issueDate: addDays(dueDate, -14),
    dueDate,
    currency: 'LKR',
  })
  await db
    .insert(schema.invoiceItems)
    .values({ invoiceId: id, description: 'Work', quantity: 1, unitPrice: 500 })
}

// Reads only, so one seed serves every test.
beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(d1)
  dispose = test.dispose

  await db.insert(schema.settings).values({
    id: 'main',
    businessName: 'Studio',
    currency: 'LKR',
    taxRateBps: 1000,
  })
  await db.insert(schema.clients).values([
    {
      id: ids.acme,
      name: 'Acme',
      email: 'a@example.com',
      phone: '+94 77 123 4567',
      address: '1 Road',
      notes: 'Prefers calls',
    },
    { id: ids.birch, name: 'Birch' },
    { id: ids.cedar, name: 'Cedar', archived: true },
  ])
  // Only Acme and Cedar owe anything more than 30 days overdue.
  await addInvoice(ids.acme, 'INV-1', 'sent', daysAgo(45), ids.lateSent)
  await addInvoice(ids.cedar, 'INV-2', 'overdue', daysAgo(31))
  await addInvoice(ids.birch, 'INV-3', 'sent', daysAgo(30))
  await addInvoice(ids.birch, 'INV-4', 'paid', daysAgo(90))
  await addInvoice(ids.birch, 'INV-5', 'draft', daysAgo(90))
  await addInvoice(ids.birch, 'INV-6', 'void', daysAgo(90))
  await addInvoice(ids.acme, 'INV-7', 'sent', addDays(today, 5))

  const breakdown = totalsFor(
    [line('Logo', 'one_time', 10000)],
    // The client chose Hosting from the optional extras when accepting.
    [{ ...line('Hosting', 'monthly', 2000), extra: true }],
    1000,
    0,
    [line('Blog', 'one_time', 500)],
  )
  await db.insert(schema.quotes).values([
    {
      id: ids.quote,
      number: 'QUO-0001',
      contactName: 'Acme Buyer',
      contactEmail: 'a@example.com',
      contactPhone: 'WhatsApp 0771234567',
      message: 'Please quote',
      contactCompany: 'Acme Ltd',
      projectTitle: 'Site',
      projectSubtitle: 'Phase 1',
      intro: 'Thanks for asking.',
      terms: 'Net 14',
      sections: { logo: false },
      selection: [],
      breakdown,
      taxRateBps: 1000,
      currency: 'LKR',
      total: breakdown.total,
      status: 'converted',
      createdAt: '2026-03-10T23:00:00.000Z',
    },
    {
      id: createId(),
      number: 'QUO-0002',
      contactName: 'Lee',
      contactEmail: 'lee@example.com',
      selection: [],
      currency: 'LKR',
      total: 100,
      createdAt: '2026-05-01T08:00:00.000Z',
    },
  ])
  await db.insert(schema.quoteEvents).values({
    quoteId: ids.quote,
    type: 'received',
  })
  await db
    .update(schema.invoices)
    .set({ sourceQuoteId: ids.quote })
    .where(eq(schema.invoices.id, ids.lateSent))

  await db.insert(schema.recurringSchedules).values([
    {
      id: ids.schedule,
      clientId: ids.acme,
      interval: 'monthly',
      nextRunDate: '2030-01-01',
      endDate: '2030-12-31',
      maxRuns: 6,
      runCount: 2,
      items: [{ description: 'Care', quantity: 2, unitPrice: 1000 }],
    },
    {
      id: createId(),
      clientId: ids.birch,
      interval: 'yearly',
      nextRunDate: '2031-01-01',
      active: false,
      items: [{ description: 'Domain', quantity: 1, unitPrice: 500 }],
    },
  ])

  await db.insert(schema.leads).values([
    {
      id: ids.lead,
      platform: 'instagram',
      handle: 'studio_x',
      profileUrl: 'https://www.instagram.com/studio_x/',
      profileKey: 'instagram:studio_x',
      note: 'Met at a fair',
      status: 'won',
      clientId: ids.acme,
      quoteId: ids.quote,
      createdAt: '2026-01-05T00:00:00.000Z',
    },
    {
      id: ids.dueLead,
      platform: 'x',
      handle: 'dana',
      profileUrl: 'https://x.com/dana',
      profileKey: 'x:dana',
      status: 'saved',
      nextActionOn: '2020-01-01',
    },
  ])
  await db.insert(schema.leadEvents).values({
    id: createId(),
    leadId: ids.dueLead,
    type: 'saved',
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  })

  await db
    .insert(schema.serviceCategories)
    .values({ id: ids.category, name: 'Web' })
  await db.insert(schema.services).values([
    {
      id: ids.design,
      categoryId: ids.category,
      name: 'Design',
      description: 'A design',
      unitPrice: 10000,
      minQuantity: 2,
    },
    {
      id: ids.hosting,
      name: 'Hosting',
      unitPrice: 2000,
      billing: 'monthly',
      sortOrder: 1,
    },
    {
      id: createId(),
      name: 'Retired',
      unitPrice: 1,
      active: false,
      sortOrder: 2,
    },
  ])
  await db.insert(schema.serviceOptionGroups).values({
    id: ids.group,
    serviceId: ids.design,
    name: 'Extras',
  })
  await db.insert(schema.serviceOptions).values([
    {
      id: ids.flat,
      serviceId: ids.design,
      groupId: ids.group,
      name: 'Rush',
      modifierType: 'flat',
      modifierValue: 300,
    },
    {
      id: ids.percent,
      serviceId: ids.design,
      name: 'Premium',
      modifierType: 'percent',
      modifierValue: 1250,
    },
  ])
  await db.insert(schema.serviceDependencies).values({
    serviceId: ids.hosting,
    requiredServiceId: ids.design,
  })
  await db
    .insert(schema.packages)
    .values({ id: ids.pkg, name: 'Starter', description: 'Begin here' })
  await db.insert(schema.packageItems).values({
    packageId: ids.pkg,
    serviceId: ids.hosting,
    quantity: 3,
  })
})

afterAll(() => dispose())

const clientWith = async (permissions: ApiPermissions = readEverything) =>
  connect((await createApiKey(db, { name: 'Test', permissions })).key)

const only = (patch: Partial<ApiPermissions>) =>
  clientWith({ ...noPermissions, ...patch })

const ok = async (
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const result = await call(client, name, args)
  expect(result.isError, result.text).toBe(false)
  return result.data
}

const fails = async (
  client: Client,
  name: string,
  args: Record<string, unknown>,
  message: RegExp,
) => {
  const result = await call(client, name, args)
  expect(result.isError).toBe(true)
  expect(result.text).toMatch(message)
}

const field = (rows: Record<string, unknown>[], key: string) =>
  rows.map((row) => row[key])

describe('invoices', () => {
  it('answers which clients are more than 30 days overdue', async () => {
    const data = await ok(await clientWith(), 'list_invoices', {
      minDaysOverdue: 31,
    })
    expect(
      data.invoices.map((i: { number: string; client: { name: string } }) => [
        i.client.name,
        i.number,
      ]),
    ).toEqual([
      ['Cedar', 'INV-2'],
      ['Acme', 'INV-1'],
    ])
    expect(field(data.invoices, 'daysOverdue')).toEqual([31, 45])
    expect(data).toMatchObject({ today, total: 2 })
  })

  it('filters by overdue, status, client, query and dates', async () => {
    const client = await clientWith()
    const numbers = async (args: Record<string, unknown>) =>
      field((await ok(client, 'list_invoices', args)).invoices, 'number').sort()
    expect(await numbers({ overdue: true })).toEqual([
      'INV-1',
      'INV-2',
      'INV-3',
    ])
    expect(await numbers({ status: 'paid' })).toEqual(['INV-4'])
    expect(await numbers({ clientId: ids.acme })).toEqual(['INV-1', 'INV-7'])
    expect(await numbers({ clientId: 'missing' })).toEqual([])
    expect(await numbers({ query: 'cedar' })).toEqual(['INV-2'])
    expect(await numbers({ dueFrom: today })).toEqual(['INV-7'])
    expect(await numbers({ dueFrom: daysAgo(31), dueTo: daysAgo(30) })).toEqual(
      ['INV-2', 'INV-3'],
    )
    expect(await numbers({ issuedTo: daysAgo(104) })).toEqual([
      'INV-4',
      'INV-5',
      'INV-6',
    ])
  })

  it('pages with a total, and refuses a limit over 100', async () => {
    const client = await clientWith()
    const page = await ok(client, 'list_invoices', { limit: 3, offset: 6 })
    expect(page).toMatchObject({ total: 7, limit: 3, offset: 6 })
    expect(page.invoices).toHaveLength(1)
    expect((await ok(client, 'list_invoices')).limit).toBe(25)
    expect((await call(client, 'list_invoices', { limit: 101 })).isError).toBe(
      true,
    )
    expect(
      (await call(client, 'list_invoices', { dueFrom: '2026-13-01' })).isError,
    ).toBe(true)
  })
})

describe('clients', () => {
  it('pages the client list', async () => {
    const data = await ok(await clientWith(), 'list_clients', {
      limit: 1,
      offset: 1,
    })
    expect(data).toMatchObject({ total: 3, clients: [{ name: 'Birch' }] })
  })

  it('get_client returns the client, invoices and lead', async () => {
    const data = await ok(await clientWith(), 'get_client', { id: ids.acme })
    expect(data.client).toMatchObject({
      name: 'Acme',
      phone: '+94 77 123 4567',
      address: '1 Road',
      notes: 'Prefers calls',
      adminUrl: `${ORIGIN}/admin/clients/${ids.acme}`,
    })
    expect(field(data.invoices, 'number').sort()).toEqual(['INV-1', 'INV-7'])
    expect(data.lead).toMatchObject({
      handle: 'studio_x',
      adminUrl: `${ORIGIN}/admin/leads/${ids.lead}`,
    })
    await fails(
      await clientWith(),
      'get_client',
      { id: 'missing' },
      /Client not found/,
    )
  })

  it('get_client leaves out what the key cannot read', async () => {
    const data = await ok(await only({ clients: 'read' }), 'get_client', {
      id: ids.acme,
    })
    expect(Object.keys(data)).toEqual(['client'])
  })
})

describe('quotes', () => {
  it('list_quotes searches, filters by date and pages', async () => {
    const client = await clientWith()
    const numbers = async (args: Record<string, unknown>) =>
      field((await ok(client, 'list_quotes', args)).quotes, 'number')
    expect(await numbers({})).toEqual(['QUO-0002', 'QUO-0001'])
    expect(await numbers({ query: 'LEE@' })).toEqual(['QUO-0002'])
    expect(
      await numbers({ createdFrom: '2026-03-10', createdTo: '2026-03-10' }),
    ).toEqual(['QUO-0001'])
    const page = await ok(client, 'list_quotes', { limit: 1 })
    expect(page).toMatchObject({ total: 2, quotes: [{ number: 'QUO-0002' }] })
    expect(page.quotes[0]).not.toHaveProperty('message')
  })

  it('get_quote returns items, timeline and the invoice', async () => {
    const { quote } = await ok(await clientWith(), 'get_quote', {
      id: ids.quote,
    })
    expect(quote).toMatchObject({
      contactPhone: 'WhatsApp 0771234567',
      message: 'Please quote',
      taxRatePercent: '10',
      breakdown: {
        lines: [{ name: 'Logo', amount: { amount: 10000 } }],
        total: { amount: 11000 },
        recurring: {
          lines: [{ name: 'Hosting', billing: 'monthly', extra: true }],
        },
        optional: [{ name: 'Blog', amount: { amount: 500 } }],
      },
      company: 'Acme Ltd',
      projectTitle: 'Site',
      projectSubtitle: 'Phase 1',
      intro: 'Thanks for asking.',
      terms: 'Net 14',
      sections: { logo: false, businessPhone: true, signature: true },
      timeline: [{ kind: 'event', type: 'received' }],
      views: { count: 0, firstViewedAt: null, lastViewedAt: null },
      invoice: { number: 'INV-1' },
      adminUrl: `${ORIGIN}/admin/quotes/${ids.quote}`,
    })
    expect(quote.breakdown.lines[0]).not.toHaveProperty('extra')
    expect(quote.breakdown.optional[0]).not.toHaveProperty('extra')
    const alone = await ok(await only({ quotes: 'read' }), 'get_quote', {
      id: ids.quote,
    })
    expect(alone.quote).not.toHaveProperty('invoice')
    await fails(
      await clientWith(),
      'get_quote',
      { id: 'missing' },
      /Quote not found/,
    )
  })

  it('export_quotes_csv returns every matching row', async () => {
    const client = await clientWith()
    const all = await ok(client, 'export_quotes_csv')
    expect(all.count).toBe(2)
    expect(all.csv.split('\r\n')).toHaveLength(3)
    expect(all.csv).toContain('Please quote')
    const some = await ok(client, 'export_quotes_csv', { status: 'new' })
    expect(some.count).toBe(1)
    expect(some.csv).not.toContain('Please quote')
  })

  it('preview_quote_schedule returns items and saves nothing', async () => {
    const client = await clientWith()
    const before = await db.select().from(schema.recurringSchedules)
    const data = await ok(client, 'preview_quote_schedule', {
      quoteId: ids.quote,
      interval: 'monthly',
    })
    expect(data).toMatchObject({
      client: { id: ids.acme },
      nextRunDate: today,
      autoSend: false,
      items: [{ description: 'Hosting', unitPrice: { amount: 2000 } }],
    })
    expect(await db.select().from(schema.recurringSchedules)).toEqual(before)

    const alone = await ok(
      await only({ quotes: 'read' }),
      'preview_quote_schedule',
      { quoteId: ids.quote, interval: 'monthly' },
    )
    expect(alone).not.toHaveProperty('client')

    await fails(
      client,
      'preview_quote_schedule',
      { quoteId: 'missing', interval: 'monthly' },
      /Quote not found/,
    )
    await fails(
      client,
      'preview_quote_schedule',
      { quoteId: ids.quote, interval: 'weekly' },
      /no weekly items/,
    )
  })
})

describe('recurring', () => {
  it('lists, searches and filters schedules', async () => {
    const client = await clientWith()
    const names = async (args: Record<string, unknown>) =>
      (await ok(client, 'list_recurring_schedules', args)).schedules.map(
        (s: { client: { name: string } }) => s.client.name,
      )
    expect(await names({})).toEqual(['Acme', 'Birch'])
    expect(await names({ status: 'paused' })).toEqual(['Birch'])
    expect(await names({ status: 'active' })).toEqual(['Acme'])
    expect(await names({ query: 'acm' })).toEqual(['Acme'])
    expect(await names({ limit: 1, offset: 1 })).toEqual(['Birch'])
  })

  it('get_recurring_schedule returns items', async () => {
    const client = await clientWith()
    const { schedule } = await ok(client, 'get_recurring_schedule', {
      id: ids.schedule,
    })
    expect(schedule).toMatchObject({
      interval: 'monthly',
      active: true,
      ended: false,
      endDate: '2030-12-31',
      maxRuns: 6,
      runCount: 2,
      total: { amount: 2200 },
      items: [{ description: 'Care', quantity: 2 }],
      adminUrl: `${ORIGIN}/admin/recurring/${ids.schedule}`,
    })
    await fails(
      client,
      'get_recurring_schedule',
      { id: 'missing' },
      /Schedule not found/,
    )
  })
})

describe('leads', () => {
  it('list_leads filters and keeps rows short', async () => {
    const client = await clientWith()
    const handles = async (args: Record<string, unknown>) =>
      field((await ok(client, 'list_leads', args)).leads, 'handle').sort()
    expect(await handles({})).toEqual(['dana', 'studio_x'])
    expect(await handles({ status: 'open' })).toEqual(['dana'])
    expect(await handles({ status: 'won' })).toEqual(['studio_x'])
    expect(await handles({ due: true })).toEqual(['dana'])
    expect(await handles({ query: 'fair' })).toEqual(['studio_x'])
    expect(await handles({ savedTo: '2026-01-05' })).toEqual(['studio_x'])
    const page = await ok(client, 'list_leads', { limit: 1 })
    expect(page.total).toBe(2)
    expect(page.leads[0]).not.toHaveProperty('note')
  })

  it('get_lead returns history, client and quote', async () => {
    const { lead } = await ok(await clientWith(), 'get_lead', { id: ids.lead })
    expect(lead).toMatchObject({
      note: 'Met at a fair',
      client: { name: 'Acme' },
      quote: { number: 'QUO-0001' },
      adminUrl: `${ORIGIN}/admin/leads/${ids.lead}`,
    })
    const alone = await ok(await only({ leads: 'read' }), 'get_lead', {
      id: ids.lead,
    })
    expect(alone.lead).not.toHaveProperty('client')
    expect(alone.lead).not.toHaveProperty('quote')
    await fails(
      await clientWith(),
      'get_lead',
      { id: 'missing' },
      /Lead not found/,
    )
  })

  it('find_lead finds a saved profile and saves nothing', async () => {
    const client = await clientWith()
    const found = await ok(client, 'find_lead', {
      input: 'https://instagram.com/Studio_X?igsh=1',
    })
    expect(found.lead).toMatchObject({ id: ids.lead })
    expect(await ok(client, 'find_lead', { input: '@nobody' })).toEqual({
      lead: null,
    })
    await fails(client, 'find_lead', { input: 'hello' }, /No link found/)
    expect(await db.select().from(schema.leads)).toHaveLength(2)
  })

  it('get_lead_stats counts the period', async () => {
    const client = await clientWith()
    expect(await ok(client, 'get_lead_stats')).toMatchObject({
      days: 30,
      platforms: [{ platform: 'x', saved: 1, replyRate: null }],
    })
    expect((await ok(client, 'get_lead_stats', { days: 365 })).days).toBe(365)
    expect((await call(client, 'get_lead_stats', { days: 7 })).isError).toBe(
      true,
    )
  })
})

describe('catalogue', () => {
  it('list_services filters and lists categories', async () => {
    const client = await clientWith()
    const names = async (args: Record<string, unknown>) =>
      field((await ok(client, 'list_services', args)).services, 'name')
    expect(await names({})).toEqual(['Design', 'Hosting', 'Retired'])
    expect(await names({ status: 'archived' })).toEqual(['Retired'])
    expect(await names({ query: 'web' })).toEqual(['Design'])
    expect(await names({ categoryId: ids.category })).toEqual(['Design'])
    const page = await ok(client, 'list_services', { limit: 1 })
    expect(page).toMatchObject({
      total: 3,
      categories: [{ id: ids.category, name: 'Web' }],
      services: [
        {
          unitPrice: { amount: 10000 },
          adminUrl: `${ORIGIN}/admin/services`,
        },
      ],
    })
    expect(page.services[0]).not.toHaveProperty('description')
  })

  it('get_service returns options and requirements', async () => {
    const client = await clientWith()
    const design = await ok(client, 'get_service', { id: ids.design })
    expect(design.service).toMatchObject({
      description: 'A design',
      minQuantity: 2,
      optionGroups: [{ id: ids.group, name: 'Extras' }],
      options: [
        { name: 'Rush', amount: { amount: 300 } },
        { name: 'Premium', percent: '12.5' },
      ],
    })
    const hosting = await ok(client, 'get_service', { id: ids.hosting })
    expect(hosting.service.requires).toMatchObject([{ id: ids.design }])
    await fails(client, 'get_service', { id: 'missing' }, /Service not found/)
  })

  it('lists and gets packages', async () => {
    const client = await clientWith()
    const list = await ok(client, 'list_packages')
    expect(list).toMatchObject({
      total: 1,
      packages: [{ name: 'Starter', serviceCount: 1 }],
    })
    expect(
      (await ok(client, 'list_packages', { status: 'archived' })).total,
    ).toBe(0)
    const data = await ok(client, 'get_package', { id: ids.pkg })
    expect(data.package).toMatchObject({
      description: 'Begin here',
      items: [{ serviceName: 'Hosting', quantity: 3 }],
    })
    await fails(client, 'get_package', { id: 'missing' }, /Package not found/)
  })

  it('preview_calculator prices selections and packages', async () => {
    const client = await clientWith()
    const picked = await ok(client, 'preview_calculator', {
      selections: [{ serviceId: ids.design, optionIds: [ids.flat] }],
    })
    // Two units (the minimum) at 10000, plus the flat 300, plus 10% tax.
    expect(picked).toMatchObject({
      selections: [{ serviceId: ids.design, quantity: 2 }],
      subtotal: { amount: 20300 },
      total: { amount: 22330 },
    })
    expect(field(picked.offeredServices, 'name')).toEqual(['Design', 'Hosting'])

    // The package pulls in the service that Hosting requires.
    const pkg = await ok(client, 'preview_calculator', { packageId: ids.pkg })
    expect(pkg).toMatchObject({
      total: { amount: 22000 },
      recurring: { total: { amount: 6600 } },
    })
    expect((await ok(client, 'preview_calculator')).total.amount).toBe(0)
    expect(await db.select().from(schema.quotes)).toHaveLength(2)
  })

  it('preview_calculator explains what cannot be priced', async () => {
    const client = await clientWith()
    const preview = (args: Record<string, unknown>, message: RegExp) =>
      fails(client, 'preview_calculator', args, message)
    await preview({ packageId: 'missing' }, /Package not found/)
    await preview(
      { selections: [{ serviceId: 'missing' }] },
      /missing: This service is not available/,
    )
    await preview(
      { selections: [{ serviceId: ids.hosting }] },
      /Hosting needs Design/,
    )
    await preview(
      { selections: [{ serviceId: ids.design, quantity: 1 }] },
      /below the minimum/,
    )
    await preview({ packageId: ids.pkg, selections: [] }, /not both/)
  })
})
