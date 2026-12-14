import { localToday } from '#/lib/leads'
import type { Client } from '@modelcontextprotocol/client'
import { eq } from 'drizzle-orm'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { runDay, tally } from '#/jobs/test-queue'
import { noPermissions, type ApiPermissions } from '#/lib/api-keys'
import { createId, createPublicToken } from '#/lib/id'
import { addDays } from '#/lib/invoices'
import { totalsFor } from '#/lib/pricing'
import { createApiKey } from '#/server/api-keys'
import { listMcpWrites } from '#/server/mcp-writes'
import { mcpTestClient, ORIGIN } from './test-client'

let db: Db
let d1: D1Database
let dispose: () => Promise<void>
let client: Client
let keyId: string

const { connect, call } = mcpTestClient(() => d1)

const today = localToday(new Date(), 'Asia/Colombo')
const dueDate = addDays(today, 3)

const everything: ApiPermissions = {
  clients: 'write',
  invoices: 'write',
  quotes: 'write',
  recurring: 'write',
  leads: 'write',
  catalogue: 'write',
}

const SECRET = 'SECRET-BANK-NUMBER'
const tokens: string[] = []
let outputs = ''

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(d1)
  dispose = test.dispose
})

afterAll(() => dispose())

const tables = [
  schema.mcpApprovals,
  schema.mcpWrites,
  schema.apiKeys,
  schema.emailLog,
  schema.leadEvents,
  schema.leads,
  schema.recurringSchedules,
  schema.invoiceItems,
  schema.invoices,
  schema.quoteEvents,
  schema.quotes,
  schema.clients,
  schema.settings,
]

beforeEach(async () => {
  for (const table of tables) await db.delete(table)
  await db.insert(schema.settings).values({
    id: 'main',
    businessName: 'Studio',
    email: 'owner@studio.example',
    currency: 'LKR',
    approvedCurrencies: ['USD', 'EUR'],
    bankAccountNumber: SECRET,
    paymentInstructions: SECRET,
    sendReminders: true,
  })
  const created = await createApiKey(db, {
    name: 'Writer',
    permissions: everything,
  })
  keyId = created.id
  client = await connect(created.key)
})

const writes = () => db.select().from(schema.mcpWrites)

/** Runs a tool that must succeed and leave exactly one row. */
async function wrote(name: string, args: Record<string, unknown>) {
  const before = (await writes()).length
  const result = await call(client, name, args)
  expect(result.text).not.toMatch(/Something went wrong|needs the owner/)
  expect(result.isError).toBe(false)
  const rows = await writes()
  expect(rows).toHaveLength(before + 1)
  expect(rows.map((row) => row.tool)).toContain(name)
  outputs += result.text
  return result.data
}

/** Runs a tool that must fail and leave no row. */
async function failed(
  name: string,
  args: Record<string, unknown>,
  message: RegExp,
) {
  const before = (await writes()).length
  const result = await call(client, name, args)
  expect(result.isError).toBe(true)
  expect(result.text).toMatch(message)
  expect(result.text).not.toMatch(/Something went wrong/)
  expect(await writes()).toHaveLength(before)
  return result.text
}

/** Every business table, to show that a held call changed nothing. */
const snapshot = async () =>
  JSON.stringify(
    await Promise.all(
      [
        schema.settings,
        schema.clients,
        schema.invoices,
        schema.invoiceItems,
        schema.quotes,
        schema.quoteEvents,
        schema.recurringSchedules,
        schema.mcpWrites,
      ].map((table) => db.select().from(table)),
    ),
  )

/**
 * The call is stored as a request for the owner, links to it, and changes
 * nothing else.
 */
async function waits(name: string, args: Record<string, unknown>) {
  const before = await snapshot()
  const requests = (await db.select().from(schema.mcpApprovals)).length
  const result = await call(client, name, args)
  expect(result.isError).toBe(false)
  expect(result.data).toMatchObject({ status: 'pending_approval' })
  expect(result.text).toMatch(/needs the owner's approval because/)
  const { id, adminUrl } = result.data.approval
  expect(adminUrl).toBe(`${ORIGIN}/admin/approvals/${id}`)
  expect(await snapshot()).toBe(before)
  const rows = await db.select().from(schema.mcpApprovals)
  expect(rows).toHaveLength(requests + 1)
  expect(rows.find((row) => row.id === id)).toMatchObject({
    tool: name,
    status: 'pending',
    callerId: keyId,
  })
  outputs += result.text
  return id as string
}

const addClient = async (
  values: Partial<typeof schema.clients.$inferInsert> = {},
) =>
  (
    await db
      .insert(schema.clients)
      .values({ name: 'Acme', email: 'ap@acme.example', ...values })
      .returning()
  )[0].id

async function addInvoice(
  values: Partial<typeof schema.invoices.$inferInsert> = {},
) {
  const clientId = values.clientId ?? (await addClient())
  const id = createId()
  const publicToken = createPublicToken()
  tokens.push(publicToken)
  await db.insert(schema.invoices).values({
    id,
    number: `T-${id}`,
    clientId,
    issueDate: today,
    dueDate,
    currency: 'LKR',
    publicToken,
    ...values,
  })
  await db
    .insert(schema.invoiceItems)
    .values({ invoiceId: id, description: 'Work', quantity: 1, unitPrice: 500 })
  return id
}

async function addSchedule(
  values: Partial<typeof schema.recurringSchedules.$inferInsert> = {},
) {
  const clientId = values.clientId ?? (await addClient())
  const id = createId()
  await db.insert(schema.recurringSchedules).values({
    id,
    clientId,
    interval: 'monthly',
    nextRunDate: today,
    items: [{ description: 'Care', quantity: 1, unitPrice: 1000 }],
    ...values,
  })
  return id
}

const line = {
  serviceId: 'site',
  name: 'Site',
  billing: 'one_time' as const,
  quantity: 1,
  unitPrice: 10000,
  baseAmount: 10000,
  options: [{ optionId: 'cms', name: 'CMS', amount: 2000 }],
  amount: 12000,
  taxable: true,
}

/** A quote as the calculator makes one, with an option on its line. */
async function addQuote(
  values: Partial<typeof schema.quotes.$inferInsert> = {},
) {
  const id = createId()
  const publicToken = createPublicToken()
  tokens.push(publicToken)
  const breakdown = totalsFor([line], [], 0, 0)
  await db.insert(schema.quotes).values({
    id,
    number: `Q-${id}`,
    contactName: 'Lee',
    contactEmail: 'lee@buyer.example',
    selection: [],
    breakdown,
    taxRateBps: 0,
    currency: 'LKR',
    total: breakdown.total,
    publicToken,
    ...values,
  })
  return id
}

const quoteRow = async (id: string) =>
  (await db.select().from(schema.quotes).where(eq(schema.quotes.id, id)))[0]
const invoiceRow = async (id: string) =>
  (await db.select().from(schema.invoices).where(eq(schema.invoices.id, id)))[0]
const clientRow = async (id: string) =>
  (await db.select().from(schema.clients).where(eq(schema.clients.id, id)))[0]
const scheduleRow = async (id: string) =>
  (
    await db
      .select()
      .from(schema.recurringSchedules)
      .where(eq(schema.recurringSchedules.id, id))
  )[0]

const items = [{ description: 'Design', quantity: 2, unitPrice: '1250.50' }]

describe('client tools', () => {
  it('create_client adds one', async () => {
    const data = await wrote('create_client', {
      name: 'Birch',
      email: 'b@birch.example',
    })
    expect(data.client.adminUrl).toBe(
      `${ORIGIN}/admin/clients/${data.client.id}`,
    )
    expect(await clientRow(data.client.id)).toMatchObject({
      name: 'Birch',
      company: '',
    })
    const withPhone = await wrote('create_client', {
      name: 'Cedar',
      phone: ' +94 77 123 4567 ',
    })
    expect((await clientRow(withPhone.client.id)).phone).toBe('+94 77 123 4567')
    await failed(
      'create_client',
      { name: 'A', phone: '1'.repeat(41) },
      /phone: Phone must be 40 characters or fewer/,
    )
    await failed('create_client', { name: ' ' }, /name: Name is required/)
    await failed('create_client', { name: 'A', email: 'nope' }, /valid email/)
  })

  it('update_client merges the fields sent', async () => {
    const id = await addClient({ company: 'Acme Ltd', notes: 'Calls' })
    await wrote('update_client', {
      id,
      address: '1 Road',
      email: 'ap@acme.example',
    })
    expect(await clientRow(id)).toMatchObject({
      name: 'Acme',
      company: 'Acme Ltd',
      notes: 'Calls',
      address: '1 Road',
    })
    await wrote('update_client', { id, phone: 'WhatsApp 0771234567' })
    expect(await clientRow(id)).toMatchObject({
      phone: 'WhatsApp 0771234567',
      address: '1 Road',
    })
    await failed('update_client', { id, name: '' }, /Name is required/)
    await failed('update_client', { id: 'missing' }, /Client not found/)
  })

  it('holds a new email address for approval', async () => {
    const id = await addClient()
    await waits('update_client', {
      id,
      email: 'other@evil.example',
      name: 'Changed',
    })
  })

  it('archive_client and restore_client', async () => {
    const id = await addClient()
    await addSchedule({ clientId: id })
    await wrote('archive_client', { id })
    expect((await clientRow(id)).archived).toBe(true)
    await wrote('restore_client', { id })
    expect((await clientRow(id)).archived).toBe(false)
    for (const name of ['archive_client', 'restore_client']) {
      await failed(name, { id: 'missing' }, /Client not found/)
      await failed(name, {}, /id/)
    }
  })

  it('holds restoring a client with an auto send schedule', async () => {
    const id = await addClient({ archived: true })
    await addSchedule({ clientId: id, autoSend: true })
    await waits('restore_client', { id })
  })
})

describe('invoice tools', () => {
  const draft = async () => ({
    clientId: await addClient(),
    issueDate: today,
    dueDate,
    taxRatePercent: '10',
    items,
  })

  it('create_invoice_draft stores minor units', async () => {
    const args = await draft()
    const data = await wrote('create_invoice_draft', args)
    expect(data.invoice).toMatchObject({
      status: 'draft',
      total: { amount: 275110 },
      adminUrl: `${ORIGIN}/admin/invoices/${data.invoice.id}`,
    })
    await failed(
      'create_invoice_draft',
      { ...args, items: [{ ...items[0], unitPrice: '1,250' }] },
      /items\.0\.unitPrice/,
    )
    await failed(
      'create_invoice_draft',
      { ...args, clientId: await addClient({ archived: true }) },
      /Archived clients cannot be invoiced/,
    )
  })

  it('update_invoice_draft keeps what is not sent', async () => {
    const id = await addInvoice({
      taxRateBps: 1000,
      discount: 100,
      advanceBps: 5000,
      notes: 'Thanks',
      paymentLink: 'https://pay.example/1',
      displayCurrency: 'USD',
      displayRate: 0.0033,
    })
    await wrote('update_invoice_draft', { id, discount: '2' })
    expect(await invoiceRow(id)).toMatchObject({
      discount: 200,
      taxRateBps: 1000,
      advanceBps: 5000,
      notes: 'Thanks',
      paymentLink: 'https://pay.example/1',
      displayCurrency: 'USD',
      displayRate: 0.0033,
    })
    const detail = await call(client, 'get_invoice', { id })
    expect(detail.data.invoice.items).toHaveLength(1)

    // The old rate does not carry over to another currency.
    await failed(
      'update_invoice_draft',
      { id, displayCurrency: 'EUR' },
      /exchange rate/,
    )
    await failed(
      'update_invoice_draft',
      { id, dueDate: '2000-01-01' },
      /Due date cannot be before/,
    )
    await failed('update_invoice_draft', { id: 'missing' }, /not found/)
    const sent = await addInvoice({ status: 'sent' })
    await failed(
      'update_invoice_draft',
      { id: sent, discount: '1' },
      /Only draft invoices/,
    )
  })

  it('holds a draft with notes or a payment link', async () => {
    const args = await draft()
    for (const extra of [
      { notes: 'Pay into account 1' },
      { paymentLink: 'https://evil.example' },
    ]) {
      await waits('create_invoice_draft', { ...args, ...extra })
    }
  })

  it('holds setting or changing notes or a payment link', async () => {
    const id = await addInvoice({
      notes: 'Thanks',
      paymentLink: 'https://pay.example/1',
    })
    for (const extra of [
      { notes: 'Pay into account 1' },
      { notes: '' },
      { paymentLink: 'https://evil.example' },
      { paymentLink: '' },
    ]) {
      await waits('update_invoice_draft', { id, discount: '1', ...extra })
    }
  })

  it('change_invoice_status marks paid and void', async () => {
    const id = await addInvoice({ status: 'sent' })
    const data = await wrote('change_invoice_status', { id, status: 'paid' })
    expect(data.invoice.status).toBe('paid')
    await wrote('change_invoice_status', {
      id: await addInvoice(),
      status: 'void',
    })
    await failed(
      'change_invoice_status',
      { id, status: 'void' },
      /cannot move from paid to void/,
    )
    await failed('change_invoice_status', { id, status: 'gone' }, /status/)
    await failed(
      'change_invoice_status',
      { id: 'missing', status: 'paid' },
      /not found/,
    )
  })

  it('change_invoice_status records how an invoice was paid', async () => {
    const issueDate = addDays(today, -5)
    const id = await addInvoice({ status: 'sent', issueDate })
    await failed(
      'change_invoice_status',
      { id, status: 'paid', paidOn: addDays(today, 1) },
      /cannot be in the future/,
    )
    await failed(
      'change_invoice_status',
      { id, status: 'paid', paidOn: addDays(issueDate, -1) },
      /cannot be before the issue date/,
    )
    await failed(
      'change_invoice_status',
      { id, status: 'void', paymentMethod: 'cash' },
      /only with paid/,
    )
    await failed(
      'change_invoice_status',
      { id, status: 'paid', paymentMethod: 'crypto' },
      /paymentMethod/,
    )

    await wrote('change_invoice_status', {
      id,
      status: 'paid',
      paidOn: addDays(today, -1),
      paymentMethod: 'cash',
      paymentReference: 'R-9',
    })
    expect(await invoiceRow(id)).toMatchObject({
      status: 'paid',
      paidOn: addDays(today, -1),
      paymentMethod: 'cash',
      paymentReference: 'R-9',
    })
    const detail = await call(client, 'get_invoice', { id })
    expect(detail.data.invoice).toMatchObject({
      payment: {
        paidOn: addDays(today, -1),
        method: 'cash',
        reference: 'R-9',
      },
      views: { count: 0, firstViewedAt: null, lastViewedAt: null },
    })

    const plain = await addInvoice({ status: 'overdue', issueDate })
    await wrote('change_invoice_status', { id: plain, status: 'paid' })
    expect(await invoiceRow(plain)).toMatchObject({
      paidOn: today,
      paymentMethod: null,
      paymentReference: '',
    })
  })

  it('create_invoice_draft and update_invoice_draft take item details', async () => {
    const args = await draft()
    const data = await wrote('create_invoice_draft', {
      ...args,
      items: [{ ...items[0], details: 'Two rounds of changes' }],
    })
    const id = data.invoice.id
    const created = await call(client, 'get_invoice', { id })
    expect(created.data.invoice.items[0].details).toBe('Two rounds of changes')

    await wrote('update_invoice_draft', {
      id,
      items: [items[0], { ...items[0], details: 'Hosting setup' }],
    })
    const updated = await call(client, 'get_invoice', { id })
    expect(
      updated.data.invoice.items.map(
        (item: { details: string }) => item.details,
      ),
    ).toEqual(['', 'Hosting setup'])
  })

  it.each([
    ['draft', 'sent'],
    ['sent', 'overdue'],
    ['paid', 'sent'],
  ] as const)('holds moving a %s invoice to %s', async (from, to) => {
    const id = await addInvoice({ status: from })
    await waits('change_invoice_status', { id, status: to })
  })

  it('holds every set_advance_paid call', async () => {
    const id = await addInvoice({ status: 'sent', advanceBps: 5000 })
    for (const paid of [true, false]) {
      await waits('set_advance_paid', { id, paid })
    }
    await failed('set_advance_paid', { id }, /paid/)
    await failed('set_advance_paid', { id: 'missing', paid: true }, /not found/)
  })
})

describe('quote tools', () => {
  const quote = { name: 'Lee', email: 'lee@buyer.example', items }

  const replied = async (clientId: string | null) => {
    const id = createId()
    await db.insert(schema.leads).values({
      id,
      platform: 'x',
      handle: id,
      profileUrl: `https://x.com/${id}`,
      profileKey: `x:${id}`,
      status: 'replied',
      clientId,
    })
    return id
  }

  it('create_quote adds one, and wins a lead', async () => {
    const data = await wrote('create_quote', quote)
    expect(data.quote).toMatchObject({
      status: 'new',
      total: { amount: 250100 },
      adminUrl: `${ORIGIN}/admin/quotes/${data.quote.id}`,
    })
    const leadId = await replied(await addClient())
    await wrote('create_quote', { ...quote, leadId })
    const [lead] = await db.select().from(schema.leads)
    expect(lead.status).toBe('won')

    await failed('create_quote', { ...quote, email: 'no' }, /email/)
    await failed(
      'create_quote',
      { ...quote, leadId: await replied(null) },
      /Make this lead a client/,
    )
  })

  it('create_quote for a lead needs write on leads', async () => {
    const { key } = await createApiKey(db, {
      name: 'Quotes',
      permissions: { ...noPermissions, quotes: 'write' },
    })
    client = await connect(key)
    await failed(
      'create_quote',
      { ...quote, leadId: await replied(await addClient()) },
      /needs write on leads/,
    )
  })

  it('update_quote changes an unsent quote', async () => {
    const id = await addQuote()
    await wrote('update_quote', { id, discount: '10' })
    expect((await quoteRow(id)).total).toBe(11000)
    await wrote('update_quote', { id, items })
    expect(await quoteRow(id)).toMatchObject({ total: 249100 })
    await failed('update_quote', { id, items: [] }, /Keep at least one item/)
    await failed('update_quote', { id: 'missing' }, /Quote not found/)
    await failed(
      'update_quote',
      { id: await addQuote({ status: 'accepted' }), adminNote: 'x' },
      /accepted quote cannot be edited/,
    )
  })

  it('update_quote leaves recurring and optional lines and the text alone', async () => {
    const extra = (name: string, billing: 'monthly' | 'one_time') => ({
      ...line,
      serviceId: name,
      name,
      billing,
      options: [],
      amount: 500,
      baseAmount: 500,
      unitPrice: 500,
    })
    const breakdown = totalsFor(
      [{ ...line, details: 'Five pages' }],
      [extra('Hosting', 'monthly')],
      0,
      0,
      [extra('Blog', 'one_time')],
    )
    const id = await addQuote({
      breakdown,
      total: breakdown.total,
      contactCompany: 'Lee Ltd',
      intro: 'Hello',
      terms: 'Net 14',
      sections: { logo: false },
    })
    await wrote('update_quote', { id, items })
    const row = await quoteRow(id)
    expect(row.breakdown?.lines.map((l) => [l.name, l.details])).toEqual([
      ['Design', undefined],
    ])
    expect(row.breakdown?.recurring).toEqual(breakdown.recurring)
    expect(row.breakdown?.optional).toEqual(breakdown.optional)
    expect(row).toMatchObject({
      total: 250100,
      contactCompany: 'Lee Ltd',
      intro: 'Hello',
      terms: 'Net 14',
      sections: { logo: false },
    })
  })

  it('keeps the lines of a sent quote when only the note changes', async () => {
    const id = await addQuote({ status: 'sent' })
    const { breakdown } = await quoteRow(id)
    await wrote('update_quote', { id, adminNote: 'Called' })
    // The same content sent back is no change either.
    await wrote('update_quote', {
      id,
      discount: '0',
      items: [
        { description: 'Site', quantity: 1, unitPrice: '100' },
        { description: 'Site: CMS', quantity: 1, unitPrice: '20.00' },
      ],
    })
    expect(await quoteRow(id)).toMatchObject({
      adminNote: 'Called',
      breakdown,
    })
  })

  it.each(['sent', 'expired'] as const)(
    'holds new items or a discount on a %s quote',
    async (status) => {
      const id = await addQuote({ status })
      await waits('update_quote', { id, items })
      await waits('update_quote', { id, discount: '1', adminNote: 'x' })
    },
  )

  it('create_quote and update_quote take the text fields', async () => {
    const text = {
      company: 'Lee Ltd',
      projectTitle: 'Site',
      projectSubtitle: 'Phase 1',
      intro: 'Hello',
      terms: 'Net 14',
    }
    const data = await wrote('create_quote', { ...quote, ...text })
    const row = await quoteRow(data.quote.id)
    expect(row).toMatchObject({
      contactCompany: 'Lee Ltd',
      projectTitle: 'Site',
      projectSubtitle: 'Phase 1',
      intro: 'Hello',
      terms: 'Net 14',
    })

    // A text change alone keeps the lines, details included.
    const breakdown = totalsFor([{ ...line, details: 'Five pages' }], [], 0, 0)
    const id = await addQuote({ breakdown, total: breakdown.total })
    await wrote('update_quote', { id, intro: 'Updated', company: 'Lee Inc' })
    const updated = await quoteRow(id)
    expect(updated).toMatchObject({
      intro: 'Updated',
      contactCompany: 'Lee Inc',
    })
    expect(updated.breakdown).toEqual(breakdown)

    // New items leave the text fields that were not sent alone.
    await wrote('update_quote', { id, items })
    expect(await quoteRow(id)).toMatchObject({
      intro: 'Updated',
      contactCompany: 'Lee Inc',
    })
    await failed('update_quote', { id, intro: 'x'.repeat(5001) }, /Intro/)
  })

  it.each(['sent', 'expired'] as const)(
    'holds a text change on a %s quote, and lets the same text through',
    async (status) => {
      const id = await addQuote({
        status,
        intro: 'Hello',
        terms: 'Net 14',
        contactCompany: 'Lee Ltd',
      })
      for (const change of [
        { intro: 'Hi' },
        { terms: 'Net 30' },
        { company: 'Other' },
        { projectTitle: 'New title' },
        { projectSubtitle: 'New subtitle' },
      ]) {
        await waits('update_quote', { id, ...change })
      }
      await wrote('update_quote', { id, intro: 'Hello', adminNote: 'Same' })
      expect(await quoteRow(id)).toMatchObject({
        intro: 'Hello',
        adminNote: 'Same',
      })
    },
  )

  it('dismiss_quotes and reopen_quote', async () => {
    const first = await addQuote()
    const second = await addQuote({ status: 'sent' })
    const accepted = await addQuote({ status: 'accepted' })
    const data = await wrote('dismiss_quotes', {
      ids: [first, second, accepted],
    })
    expect(data.dismissed.map((row: { id: string }) => row.id).sort()).toEqual(
      [first, second].sort(),
    )
    expect((await quoteRow(accepted)).status).toBe('accepted')
    await failed('dismiss_quotes', { ids: [] }, /ids/)
    await failed('dismiss_quotes', { ids: [accepted] }, /can be dismissed/)

    await wrote('reopen_quote', { id: first })
    expect((await quoteRow(first)).status).toBe('new')
    await failed('reopen_quote', { id: accepted }, /Only a dismissed quote/)
    await failed('reopen_quote', { id: 'missing' }, /Quote not found/)
    await failed('reopen_quote', {}, /id/)
  })

  it('dismiss_quotes takes the 100 ids its input allows', async () => {
    const ids: string[] = []
    for (let i = 0; i < 100; i++) ids.push(await addQuote({ status: 'sent' }))
    const data = await wrote('dismiss_quotes', { ids })
    expect(data.dismissed).toHaveLength(100)
    for (const id of [ids[0], ids[99]]) {
      expect((await quoteRow(id)).status).toBe('dismissed')
    }
  })

  it('convert_quote_to_invoice makes one draft', async () => {
    const id = await addQuote()
    const data = await wrote('convert_quote_to_invoice', {
      id,
      advancePercent: 50,
    })
    expect(data.created).toBe(true)
    expect(await invoiceRow(data.invoice.id)).toMatchObject({
      status: 'draft',
      issueDate: today,
      advanceBps: 5000,
    })
    // A repeat returns the same invoice and writes nothing.
    const count = (await writes()).length
    const again = await call(client, 'convert_quote_to_invoice', { id })
    expect(again.data).toMatchObject({
      created: false,
      invoice: { id: data.invoice.id },
    })
    expect(await writes()).toHaveLength(count)

    await failed(
      'convert_quote_to_invoice',
      { id, advancePercent: 100 },
      /advancePercent/,
    )
    await failed(
      'convert_quote_to_invoice',
      { id: await addQuote({ status: 'dismissed' }) },
      /Reopen this quote/,
    )
  })

  it('convert_quote_to_invoice refuses a declined quote', async () => {
    const id = await addQuote({ status: 'declined' })
    await failed('convert_quote_to_invoice', { id }, /declined/)
    expect((await quoteRow(id)).status).toBe('declined')
    expect(
      await db
        .select()
        .from(schema.invoices)
        .where(eq(schema.invoices.sourceQuoteId, id)),
    ).toEqual([])
  })
})

describe('recurring tools', () => {
  const base = { interval: 'monthly', nextRunDate: today, items }

  it('create_recurring_schedule adds one, from a client or a quote', async () => {
    const data = await wrote('create_recurring_schedule', {
      ...base,
      clientId: await addClient(),
    })
    expect(data.schedule).toMatchObject({
      autoSend: false,
      active: true,
      adminUrl: `${ORIGIN}/admin/recurring/${data.schedule.id}`,
    })
    const fromQuote = await wrote('create_recurring_schedule', {
      ...base,
      quoteId: await addQuote(),
    })
    expect((await clientRow(fromQuote.schedule.client.id)).email).toBe(
      'lee@buyer.example',
    )

    await failed('create_recurring_schedule', base, /Choose a client/)
    await failed(
      'create_recurring_schedule',
      { ...base, clientId: await addClient({ archived: true }) },
      /Archived clients/,
    )
  })

  it('needs write on clients to start from a quote', async () => {
    const { key } = await createApiKey(db, {
      name: 'Recurring',
      permissions: { ...noPermissions, recurring: 'write' },
    })
    client = await connect(key)
    await failed(
      'create_recurring_schedule',
      { ...base, quoteId: await addQuote() },
      /needs write on clients/,
    )
  })

  it('update, pause and resume', async () => {
    const id = await addSchedule()
    await wrote('update_recurring_schedule', { id, interval: 'yearly' })
    expect(await scheduleRow(id)).toMatchObject({
      interval: 'yearly',
      nextRunDate: today,
      items: [{ description: 'Care', quantity: 1, unitPrice: 1000 }],
    })
    await wrote('pause_recurring_schedule', { id })
    expect((await scheduleRow(id)).active).toBe(false)
    await wrote('resume_recurring_schedule', { id })
    expect((await scheduleRow(id)).active).toBe(true)

    await failed(
      'update_recurring_schedule',
      { id, nextRunDate: 'soon' },
      /nextRunDate/,
    )
    await failed(
      'update_recurring_schedule',
      { id, clientId: 'missing' },
      /existing client/,
    )
    for (const name of [
      'update_recurring_schedule',
      'pause_recurring_schedule',
      'resume_recurring_schedule',
    ]) {
      await failed(name, { id: 'missing' }, /Schedule not found/)
      await failed(name, {}, /id/)
    }
  })

  it('sets, returns and clears an end', async () => {
    const created = await wrote('create_recurring_schedule', {
      ...base,
      clientId: await addClient(),
      endDate: addDays(today, 90),
      maxRuns: 3,
    })
    expect(created.schedule).toMatchObject({
      endDate: addDays(today, 90),
      maxRuns: 3,
      runCount: 0,
      ended: false,
    })
    const id = created.schedule.id
    expect(await scheduleRow(id)).toMatchObject({
      endDate: addDays(today, 90),
      maxRuns: 3,
    })

    await wrote('update_recurring_schedule', { id, interval: 'yearly' })
    expect(await scheduleRow(id)).toMatchObject({
      endDate: addDays(today, 90),
      maxRuns: 3,
    })

    const cleared = await wrote('update_recurring_schedule', {
      id,
      endDate: null,
      maxRuns: null,
    })
    expect(cleared.schedule).toMatchObject({ endDate: null, maxRuns: null })

    await failed(
      'update_recurring_schedule',
      { id, endDate: addDays(today, -1) },
      /endDate: The end date cannot be before the next run date/,
    )
    for (const maxRuns of [0, 1000]) {
      await failed(
        'update_recurring_schedule',
        { id, maxRuns },
        /maxRuns: Use 1 to 999 runs/,
      )
    }
  })

  it('turns auto send off without approval', async () => {
    const id = await addSchedule({ autoSend: true })
    await wrote('update_recurring_schedule', { id, autoSend: false })
  })

  it('holds anything that would auto send', async () => {
    const clientId = await addClient()
    await waits('create_recurring_schedule', {
      ...base,
      clientId,
      autoSend: true,
    })
    const manual = await addSchedule()
    await waits('update_recurring_schedule', { id: manual, autoSend: true })
    const auto = await addSchedule({ autoSend: true, active: false })
    await waits('update_recurring_schedule', { id: auto, items })
    await waits('resume_recurring_schedule', { id: auto })
  })
})

describe('lead tools', () => {
  const saved = async () =>
    (await wrote('save_lead', { input: '@studio_x', note: 'Fair' })).lead.id

  it('save_lead saves once', async () => {
    const id = await saved()
    const count = (await writes()).length
    const again = await call(client, 'save_lead', {
      input: '@studio_x',
      note: 'Overwrite?',
    })
    expect(again.data).toMatchObject({ existing: true, lead: { id } })
    expect(await writes()).toHaveLength(count)
    await failed('save_lead', { input: ' ' }, /input/)
    await failed('save_lead', { input: 'not a profile' }, /handle|link/i)
  })

  it('update_lead keeps what is not sent', async () => {
    const id = await saved()
    await wrote('update_lead', { id, name: 'Dana' })
    const [lead] = await db.select().from(schema.leads)
    expect(lead).toMatchObject({ name: 'Dana', note: 'Fair' })
    await failed('update_lead', { id, name: 'x'.repeat(121) }, /120/)
    await failed('update_lead', { id: 'missing' }, /Lead not found/)
  })

  it('apply_lead_action then make_client_from_lead', async () => {
    const id = await saved()
    await failed(
      'make_client_from_lead',
      { leadId: id, name: 'Dana' },
      /Only a lead that replied/,
    )
    await wrote('apply_lead_action', { id, action: 'mark_messaged' })
    const data = await wrote('apply_lead_action', { id, action: 'replied' })
    expect(data.lead.status).toBe('replied')
    await failed('apply_lead_action', { id, action: 'close' }, /reason/)
    await failed('apply_lead_action', { id, action: 'mark_messaged' }, /./)

    await failed(
      'make_client_from_lead',
      { leadId: id, name: 'Dana', email: 'no' },
      /client\.email/,
    )
    const made = await wrote('make_client_from_lead', {
      leadId: id,
      name: 'Dana',
    })
    expect(made.client.adminUrl).toBe(
      `${ORIGIN}/admin/clients/${made.client.id}`,
    )
  })
})

describe('write records', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('names the key and the record, and lists the newest first', async () => {
    const first = await wrote('create_client', { name: 'One' })
    const second = await wrote('create_client', { name: 'Two' })
    const rows = await listMcpWrites(db)
    expect(rows[0]).toMatchObject({
      tool: 'create_client',
      callerKind: 'key',
      callerName: 'Writer',
      targetId: second.client.id,
    })
    expect(rows[1].targetId).toBe(first.client.id)
    expect((await writes())[0].callerId).toBe(keyId)

    for (let i = 0; i < 20; i++) {
      await db.insert(schema.mcpWrites).values({
        tool: 'save_lead',
        callerKind: 'key',
        callerId: keyId,
        targetId: 'x',
      })
    }
    expect(await listMcpWrites(db)).toHaveLength(20)
  })

  it('still reports the change when the record cannot be saved', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await d1.prepare('alter table mcp_writes rename to mcp_writes_gone').run()
    try {
      const result = await call(client, 'create_client', { name: 'Kept' })
      expect(result.isError).toBe(false)
      expect(await clientRow(result.data.client.id)).toBeDefined()
      expect(log.mock.calls[0][0]).toContain('was not recorded')
    } finally {
      await d1.prepare('alter table mcp_writes_gone rename to mcp_writes').run()
    }
  })

  it('marks which tools can be retried or destroy data', async () => {
    const tools = (await client.listTools()).tools.filter(
      (tool) => !tool.annotations?.readOnlyHint,
    )
    expect(tools).toHaveLength(32)
    for (const { name, annotations, inputSchema } of tools) {
      expect(inputSchema.additionalProperties).toBe(false)
      expect(annotations?.openWorldHint).toBe(false)
      if (name.startsWith('create_')) {
        expect(annotations?.idempotentHint).toBe(false)
      }
      if (
        /^(change|set|archive|restore|dismiss|update|pause|resume|reopen|apply)_/.test(
          name,
        )
      ) {
        expect(annotations?.destructiveHint).toBe(true)
      }
    }
    const create = tools.find((tool) => tool.name === 'create_invoice_draft')
    expect(create?.description).toMatch(/check list_invoices/)
  })
})

describe('the daily job after the allowed writes', () => {
  it('emails no client', async () => {
    const mine = 'owner@studio.example'
    const existing = await addClient({ email: 'old@client.example' })
    const sent = await addInvoice({ clientId: existing, status: 'sent' })
    await db
      .update(schema.invoices)
      .set({ advanceBps: 5000, dueDate: addDays(today, 30) })
      .where(eq(schema.invoices.id, sent))
    const paused = await addSchedule({ clientId: existing, active: false })
    const archived = await addClient({ archived: true })
    await addSchedule({ clientId: archived })
    const quoteId = await addQuote()
    const dismissed = await addQuote({ status: 'dismissed' })

    const made = await wrote('create_client', {
      name: 'New',
      email: 'new@client.example',
    })
    const clientId = made.client.id
    await wrote('update_client', { id: existing, company: 'Co' })
    await wrote('archive_client', { id: existing })
    await wrote('restore_client', { id: existing })
    await wrote('restore_client', { id: archived })
    const draft = await wrote('create_invoice_draft', {
      clientId,
      issueDate: today,
      dueDate,
      taxRatePercent: '0',
      items,
    })
    await wrote('update_invoice_draft', {
      id: draft.invoice.id,
      discount: '1',
    })
    await wrote('change_invoice_status', { id: sent, status: 'paid' })
    await wrote('create_quote', {
      name: 'New',
      email: 'new@client.example',
      items,
    })
    await wrote('update_quote', { id: quoteId, items })
    await wrote('dismiss_quotes', { ids: [quoteId] })
    await wrote('reopen_quote', { id: dismissed })
    await wrote('convert_quote_to_invoice', { id: dismissed })
    const schedule = await wrote('create_recurring_schedule', {
      clientId,
      interval: 'weekly',
      nextRunDate: today,
      items,
    })
    await wrote('update_recurring_schedule', {
      id: schedule.schedule.id,
      interval: 'monthly',
    })
    await wrote('pause_recurring_schedule', { id: paused })
    await wrote('resume_recurring_schedule', { id: paused })
    const lead = await wrote('save_lead', { input: '@buyer' })
    const id = lead.lead.id
    await wrote('update_lead', { id, name: 'Buyer' })
    await wrote('apply_lead_action', { id, action: 'mark_messaged' })
    await wrote('apply_lead_action', { id, action: 'replied' })
    await wrote('make_client_from_lead', {
      leadId: id,
      name: 'Buyer',
      email: 'buyer@client.example',
    })

    const recipients: string[] = []
    const fetcher = (async (url: unknown, init?: RequestInit) => {
      if (!String(url).includes('resend')) {
        return Response.json([{ quote: 'USD', rate: 0.0033 }])
      }
      recipients.push(...[JSON.parse(String(init?.body)).to].flat())
      return Response.json({ id: 'email' })
    }) as typeof fetch
    const env = {
      DB: d1,
      RESEND_API_KEY: 're_test',
      EMAIL_FROM: 'Studio <studio@studio.example>',
      APP_ORIGIN: ORIGIN,
    }
    const day = await runDay(env, new Date(), fetcher)
    // The schedules did run, so there was something to send.
    expect(tally(day, 'recurring-run').done).toBeGreaterThan(0)
    expect(tally(day, 'invoice-reminder').done).toBe(0)
    expect(tally(day, 'quote-reminder').done).toBe(0)
    expect(recipients.filter((to) => to !== mine)).toEqual([])

    // The same run does email once the owner marks an invoice sent.
    await db
      .update(schema.invoices)
      .set({ status: 'sent', publicToken: createPublicToken() })
      .where(eq(schema.invoices.id, draft.invoice.id))
    const control = await runDay(env, new Date(), fetcher)
    expect(tally(control, 'invoice-reminder').done).toBe(1)
    expect(recipients).toContain('new@client.example')
  })
})

describe('results', () => {
  it('never carry a token or bank detail', () => {
    expect(outputs.length).toBeGreaterThan(0)
    for (const secret of [SECRET, ...tokens]) {
      expect(outputs).not.toContain(secret)
    }
    expect(outputs).not.toMatch(/publicToken|keyHash|bank|paymentInstructions/i)
  })
})
