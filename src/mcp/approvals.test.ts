import type { Client } from '@modelcontextprotocol/client'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { runDailyJobs } from '#/jobs/daily'
import { noPermissions, type ApiPermissions } from '#/lib/api-keys'
import { formatMinor } from '#/lib/decimal'
import { createId, createPublicToken } from '#/lib/id'
import { addDays, toIsoDate } from '#/lib/invoices'
import { totalsFor } from '#/lib/pricing'
import {
  createApiKey,
  revokeApiKey,
  updateApiKeyPermissions,
} from '#/server/api-keys'
import {
  approveApproval,
  countPendingApprovals,
  getApproval,
  listApprovals,
  rejectApproval,
} from '#/server/mcp-approvals'
import { executeApproved } from './execute-approval'
import { mcpTestClient, ORIGIN } from './test-client'

let db: Db
let d1: D1Database
let dispose: () => Promise<void>
let client: Client
let keyId: string

const { connect, call } = mcpTestClient(() => d1)

const today = toIsoDate(new Date())
const HOUR = 60 * 60 * 1000
const SECRET = 'SECRET-BANK-NUMBER'
const tokens: string[] = []
let outputs = ''

const everything: ApiPermissions = {
  clients: 'write',
  invoices: 'write',
  quotes: 'write',
  recurring: 'write',
  leads: 'write',
  catalogue: 'write',
}

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(d1)
  dispose = test.dispose
})

afterAll(() => dispose())

beforeEach(async () => {
  // One batch, because each query to the test database opens a connection
  // and the whole suite comes close to the machine's limit on ports.
  await db.batch([
    db.delete(schema.mcpApprovals),
    db.delete(schema.mcpWrites),
    db.delete(schema.apiKeys),
    db.delete(schema.emailLog),
    db.delete(schema.recurringSchedules),
    db.delete(schema.invoiceItems),
    db.delete(schema.invoices),
    db.delete(schema.quoteEvents),
    db.delete(schema.quotes),
    db.delete(schema.clients),
    db.delete(schema.settings),
    db.insert(schema.settings).values({
      id: 'main',
      businessName: 'Studio',
      email: 'owner@studio.example',
      currency: 'LKR',
      bankAccountNumber: SECRET,
      bankName: SECRET,
      paymentInstructions: SECRET,
      sendReminders: true,
    }),
  ])
  const created = await createApiKey(db, {
    name: 'Agent',
    permissions: everything,
  })
  keyId = created.id
  client = await connect(created.key)
})

const fetcher = (() =>
  Promise.resolve(Response.json([]))) as unknown as typeof fetch

/** The owner approves, as the admin action does, at `at`. */
const approve = (id: string, at = new Date()) =>
  approveApproval(db, id, at, (request) =>
    executeApproved(db, request, {
      origin: ORIGIN,
      fetcher,
      now: () => at,
    }),
  )

const writes = () => db.select().from(schema.mcpWrites)
const requestRow = async (id: string) =>
  (
    await db
      .select()
      .from(schema.mcpApprovals)
      .where(eq(schema.mcpApprovals.id, id))
  )[0]

const addClient = async (
  values: Partial<typeof schema.clients.$inferInsert> = {},
) =>
  (
    await db
      .insert(schema.clients)
      .values({ name: 'Acme', email: 'ap@acme.example', ...values })
      .returning()
  )[0].id

const clientRow = async (id: string) =>
  (await db.select().from(schema.clients).where(eq(schema.clients.id, id)))[0]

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
    dueDate: addDays(today, 3),
    currency: 'LKR',
    publicToken,
    ...values,
  })
  await db
    .insert(schema.invoiceItems)
    .values({ invoiceId: id, description: 'Work', quantity: 1, unitPrice: 500 })
  return id
}

const invoiceRow = async (id: string) =>
  (await db.select().from(schema.invoices).where(eq(schema.invoices.id, id)))[0]

async function addSchedule(
  values: Partial<typeof schema.recurringSchedules.$inferInsert> = {},
) {
  const clientId = values.clientId ?? (await addClient())
  const id = createId()
  await db.insert(schema.recurringSchedules).values({
    id,
    clientId,
    interval: 'monthly',
    nextRunDate: addDays(today, 7),
    items: [{ description: 'Care', quantity: 1, unitPrice: 1000 }],
    ...values,
  })
  return id
}

const scheduleRow = async (id: string) =>
  (
    await db
      .select()
      .from(schema.recurringSchedules)
      .where(eq(schema.recurringSchedules.id, id))
  )[0]

async function addQuote(values: Partial<typeof schema.quotes.$inferInsert>) {
  const id = createId()
  const publicToken = createPublicToken()
  tokens.push(publicToken)
  const breakdown = totalsFor(
    [
      {
        serviceId: 'site',
        name: 'Site',
        billing: 'one_time',
        quantity: 1,
        unitPrice: 10000,
        baseAmount: 10000,
        options: [],
        amount: 10000,
        taxable: true,
      },
    ],
    [],
    0,
    0,
  )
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

const items = [{ description: 'Design', quantity: 2, unitPrice: '1250.50' }]

type Case = {
  tool: string
  args: Record<string, unknown>
  /** Whether the change was made. */
  applied: () => Promise<boolean>
  /** Changes a record the request touches, but not as the request would. */
  touch: () => Promise<void>
}

/** One case for each row of the approval table, some rows with several tools. */
const CASES: Record<string, () => Promise<Case>> = {
  'a draft invoice moved to sent': async () => {
    const id = await addInvoice()
    return {
      tool: 'change_invoice_status',
      args: { id, status: 'sent' },
      applied: async () => (await invoiceRow(id)).status === 'sent',
      touch: async () => {
        await db
          .update(schema.invoices)
          .set({ discount: 1 })
          .where(eq(schema.invoices.id, id))
      },
    }
  },
  'a sent invoice moved to overdue': async () => {
    const id = await addInvoice({ status: 'sent' })
    return {
      tool: 'change_invoice_status',
      args: { id, status: 'overdue' },
      applied: async () => (await invoiceRow(id)).status === 'overdue',
      touch: async () => {
        await db
          .update(schema.invoices)
          .set({ status: 'paid' })
          .where(eq(schema.invoices.id, id))
      },
    }
  },
  'a paid invoice moved back to sent': async () => {
    const id = await addInvoice({ status: 'paid' })
    return {
      tool: 'change_invoice_status',
      args: { id, status: 'sent' },
      applied: async () => (await invoiceRow(id)).status === 'sent',
      touch: async () => {
        await db
          .update(schema.invoices)
          .set({ notes: 'Edited' })
          .where(eq(schema.invoices.id, id))
      },
    }
  },
  'a new schedule with auto send': async () => {
    const clientId = await addClient()
    return {
      tool: 'create_recurring_schedule',
      args: {
        clientId,
        interval: 'monthly',
        nextRunDate: addDays(today, 7),
        items,
        autoSend: true,
      },
      applied: async () =>
        (await db.select().from(schema.recurringSchedules)).length === 1,
      touch: async () => {
        await db
          .update(schema.clients)
          .set({ address: '2 Road' })
          .where(eq(schema.clients.id, clientId))
      },
    }
  },
  'an edit to a schedule with auto send': async () => {
    const id = await addSchedule({ autoSend: true })
    return {
      tool: 'update_recurring_schedule',
      args: { id, interval: 'yearly' },
      applied: async () => (await scheduleRow(id)).interval === 'yearly',
      touch: async () => {
        await db
          .update(schema.recurringSchedules)
          .set({ nextRunDate: addDays(today, 9) })
          .where(eq(schema.recurringSchedules.id, id))
      },
    }
  },
  'resuming a schedule with auto send': async () => {
    const id = await addSchedule({ autoSend: true, active: false })
    return {
      tool: 'resume_recurring_schedule',
      args: { id },
      applied: async () => (await scheduleRow(id)).active,
      touch: async () => {
        await db
          .update(schema.recurringSchedules)
          .set({ autoSend: false })
          .where(eq(schema.recurringSchedules.id, id))
      },
    }
  },
  'restoring a client with an auto send schedule': async () => {
    const id = await addClient({ archived: true })
    const scheduleId = await addSchedule({ clientId: id, autoSend: true })
    return {
      tool: 'restore_client',
      args: { id },
      applied: async () => !(await clientRow(id)).archived,
      touch: async () => {
        await db
          .update(schema.recurringSchedules)
          .set({ active: false })
          .where(eq(schema.recurringSchedules.id, scheduleId))
      },
    }
  },
  "a change to a client's email": async () => {
    const id = await addClient()
    return {
      tool: 'update_client',
      args: { id, email: 'new@acme.example' },
      applied: async () => (await clientRow(id)).email === 'new@acme.example',
      touch: async () => {
        await db
          .update(schema.clients)
          .set({ notes: 'Called' })
          .where(eq(schema.clients.id, id))
      },
    }
  },
  'new items on a sent quote': async () => {
    const id = await addQuote({ status: 'sent' })
    return {
      tool: 'update_quote',
      args: { id, items },
      applied: async () => (await quoteRow(id)).total === 250100,
      touch: async () => {
        await db
          .update(schema.quotes)
          .set({ adminNote: 'Edited' })
          .where(eq(schema.quotes.id, id))
      },
    }
  },
  'a payment link on a draft': async () => {
    const id = await addInvoice()
    return {
      tool: 'update_invoice_draft',
      args: { id, paymentLink: 'https://pay.example/1' },
      applied: async () =>
        (await invoiceRow(id)).paymentLink === 'https://pay.example/1',
      touch: async () => {
        await db
          .update(schema.invoiceItems)
          .set({ quantity: 3 })
          .where(eq(schema.invoiceItems.invoiceId, id))
      },
    }
  },
  'a new draft with a payment link': async () => {
    const clientId = await addClient()
    return {
      tool: 'create_invoice_draft',
      args: {
        clientId,
        issueDate: today,
        dueDate: addDays(today, 3),
        taxRatePercent: '0',
        items,
        paymentLink: 'https://pay.example/2',
      },
      applied: async () => (await db.select().from(schema.invoices)).length > 0,
      touch: async () => {
        await db
          .update(schema.clients)
          .set({ company: 'Acme Ltd' })
          .where(eq(schema.clients.id, clientId))
      },
    }
  },
  'invoice notes': async () => {
    const id = await addInvoice({ notes: 'Thanks' })
    return {
      tool: 'update_invoice_draft',
      args: { id, notes: 'Pay into account 1' },
      applied: async () =>
        (await invoiceRow(id)).notes === 'Pay into account 1',
      touch: async () => {
        await db
          .update(schema.invoices)
          .set({ dueDate: addDays(today, 5) })
          .where(eq(schema.invoices.id, id))
      },
    }
  },
  'marking an advance paid': async () => {
    const id = await addInvoice({ status: 'sent', advanceBps: 5000 })
    return {
      tool: 'set_advance_paid',
      args: { id, paid: true },
      applied: async () => (await invoiceRow(id)).advancePaidAt !== null,
      touch: async () => {
        await db
          .update(schema.invoices)
          .set({ advanceBps: 4000 })
          .where(eq(schema.invoices.id, id))
      },
    }
  },
  'marking an advance unpaid': async () => {
    const id = await addInvoice({
      status: 'sent',
      advanceBps: 5000,
      advancePaidAt: new Date().toISOString(),
    })
    return {
      tool: 'set_advance_paid',
      args: { id, paid: false },
      applied: async () => (await invoiceRow(id)).advancePaidAt === null,
      touch: async () => {
        await db
          .update(schema.invoices)
          .set({ status: 'overdue' })
          .where(eq(schema.invoices.id, id))
      },
    }
  },
}

/**
 * Further tools or transitions for a row that already has a case. Rejecting
 * and expiring run no tool code, so these skip those two tests.
 */
const SAME_ROW = new Set([
  'a sent invoice moved to overdue',
  'a paid invoice moved back to sent',
  'an edit to a schedule with auto send',
  'resuming a schedule with auto send',
  'a new draft with a payment link',
  'marking an advance unpaid',
])

function oncePerRow(name: string, title: string, test: () => Promise<void>) {
  if (!SAME_ROW.has(name)) it(title, test)
}

/** Asks for the change and returns the request's ID. */
async function ask(test: Case) {
  const result = await call(client, test.tool, test.args)
  expect(result.isError).toBe(false)
  expect(result.data.status).toBe('pending_approval')
  outputs += result.text
  return result.data.approval.id as string
}

describe.each(Object.keys(CASES))('approval for %s', (name) => {
  it('waits, changing nothing', async () => {
    const test = await CASES[name]()
    const id = await ask(test)
    expect(await test.applied()).toBe(false)
    expect(await writes()).toHaveLength(0)
    expect(await countPendingApprovals(db, new Date())).toBe(1)

    const { data } = await call(client, 'get_approval', { id })
    outputs += JSON.stringify(data)
    expect(data.approval).toMatchObject({
      id,
      tool: test.tool,
      status: 'pending',
      result: null,
      adminUrl: `${ORIGIN}/admin/approvals/${id}`,
    })
    expect(data.approval.title.length).toBeGreaterThan(0)
    expect(data.approval.changes.length).toBeGreaterThan(0)
    for (const change of data.approval.changes) {
      expect(change.from).not.toBe(change.to)
    }
  })

  it('runs once when approved', async () => {
    const test = await CASES[name]()
    const id = await ask(test)
    const outcome = await approve(id)
    expect(outcome).toMatchObject({ ok: true })
    expect(await test.applied()).toBe(true)
    expect(await requestRow(id)).toMatchObject({ status: 'done' })
    const recorded = await writes()
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({ tool: test.tool, callerId: keyId })

    expect(await approve(id)).toEqual({
      ok: false,
      error: 'The request was already approved.',
    })
    expect(await writes()).toHaveLength(1)

    const { data } = await call(client, 'get_approval', { id })
    outputs += JSON.stringify(data)
    expect(data.approval.status).toBe('done')
    expect(data.approval.result).toEqual(outcome.ok && outcome.result)
  })

  oncePerRow(name, 'does nothing when rejected', async () => {
    const test = await CASES[name]()
    const id = await ask(test)
    expect(await rejectApproval(db, id, new Date())).toEqual({ ok: true })
    expect(await requestRow(id)).toMatchObject({ status: 'rejected' })
    expect(await approve(id)).toMatchObject({
      ok: false,
      error: 'The request was already rejected.',
    })
    expect(await test.applied()).toBe(false)
    expect(await writes()).toHaveLength(0)
  })

  oncePerRow(name, 'cannot be approved after 24 hours', async () => {
    const test = await CASES[name]()
    const id = await ask(test)
    const later = new Date(Date.now() + 24 * HOUR + 1000)
    expect(await approve(id, later)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/expired/),
    })
    expect(await requestRow(id)).toMatchObject({ status: 'expired' })
    expect(await rejectApproval(db, id, later)).toMatchObject({ ok: false })
    expect(await test.applied()).toBe(false)
    expect(await writes()).toHaveLength(0)
  })

  it('fails when a record it touches changed', async () => {
    const test = await CASES[name]()
    const id = await ask(test)
    await test.touch()
    const outcome = await approve(id)
    expect(outcome).toMatchObject({
      ok: false,
      error: expect.stringMatching(/changed after it was made/),
    })
    expect(await requestRow(id)).toMatchObject({
      status: 'failed',
      result: { error: expect.stringMatching(/changed/) },
    })
    expect(await test.applied()).toBe(false)
    expect(await writes()).toHaveLength(0)
  })
})

describe('approving', () => {
  const draft = async () => {
    const test = await CASES['a payment link on a draft']()
    return { test, id: await ask(test) }
  }

  it('runs once when approved twice at the same time', async () => {
    const { test, id } = await draft()
    const outcomes = await Promise.all([approve(id), approve(id)])
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1)
    expect(await test.applied()).toBe(true)
    expect(await writes()).toHaveLength(1)
  })

  it('refuses when the key was revoked', async () => {
    const { test, id } = await draft()
    await revokeApiKey(db, keyId, new Date())
    expect(await approve(id)).toEqual({
      ok: false,
      error: 'The key that asked was revoked.',
    })
    expect(await requestRow(id)).toMatchObject({ status: 'failed' })
    expect(await test.applied()).toBe(false)
  })

  it('refuses when the key lost the permission', async () => {
    const { test, id } = await draft()
    await updateApiKeyPermissions(db, keyId, {
      ...everything,
      invoices: 'read',
    })
    expect(await approve(id)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/no longer has the permissions/),
    })
    expect(await test.applied()).toBe(false)
  })

  it('reports a domain rule that fails at approval', async () => {
    const { test, id } = await draft()
    // A sent invoice can no longer be edited, and the record changed too.
    await db.update(schema.invoices).set({ status: 'sent' })
    expect(await approve(id)).toMatchObject({ ok: false })
    expect(await test.applied()).toBe(false)
  })

  it('sends no email, even with reminders on', async () => {
    const recipients: string[] = []
    const mail = (async (url: unknown, init?: RequestInit) => {
      if (String(url).includes('resend')) {
        recipients.push(...[JSON.parse(String(init?.body)).to].flat())
        return Response.json({ id: 'email' })
      }
      return Response.json([])
    }) as typeof fetch
    for (const name of Object.keys(CASES)) {
      const id = await ask(await CASES[name]())
      expect(
        await approveApproval(db, id, new Date(), (request) =>
          executeApproved(db, request, {
            origin: ORIGIN,
            fetcher: mail,
            now: () => new Date(),
          }),
        ),
      ).toMatchObject({ ok: true })
    }
    expect(recipients).toEqual([])
  })

  it('stops an approved request from being stored again', async () => {
    const { id } = await draft()
    await approve(id)
    // The draft now has the link, so asking again needs no approval.
    const again = await call(client, 'update_invoice_draft', {
      id: (await db.select().from(schema.invoices))[0].id,
      paymentLink: 'https://pay.example/1',
    })
    expect(again.data.status).toBeUndefined()
    expect(again.data.invoice).toBeDefined()
  })
})

describe('the daily job while requests wait', () => {
  it('emails no client', async () => {
    const recipients: string[] = []
    const mail = (async (url: unknown, init?: RequestInit) => {
      if (String(url).includes('resend')) {
        recipients.push(...[JSON.parse(String(init?.body)).to].flat())
      }
      return Response.json({ id: 'email' })
    }) as typeof fetch
    const run = () =>
      runDailyJobs(
        {
          DB: d1,
          RESEND_API_KEY: 're_test',
          EMAIL_FROM: 'Studio <studio@studio.example>',
          APP_ORIGIN: ORIGIN,
        },
        new Date(),
        mail,
      )
    const clientMail = () =>
      recipients.filter((to) => to !== 'owner@studio.example')

    const cases = []
    for (const name of Object.keys(CASES)) cases.push(await CASES[name]())
    // Some fixtures are already sent, so this run may email their clients.
    await run()
    recipients.length = 0

    const ids = []
    for (const test of cases) ids.push(await ask(test))
    await run()
    expect(clientMail()).toEqual([])

    // The same run emails once the owner approves moving a draft to sent.
    expect(await approve(ids[0])).toMatchObject({ ok: true })
    await run()
    expect(clientMail()).toEqual(['ap@acme.example'])
  })
})

describe('approval tools', () => {
  it('show a key only its own requests', async () => {
    const mine = await ask(await CASES['invoice notes']())
    const other = await createApiKey(db, {
      name: 'Other',
      permissions: noPermissions,
    })
    const otherClient = await connect(other.key)
    expect((await call(otherClient, 'list_approvals')).data).toMatchObject({
      total: 0,
      approvals: [],
    })
    const hidden = await call(otherClient, 'get_approval', { id: mine })
    expect(hidden).toMatchObject({ isError: true, text: 'Request not found.' })

    const listed = await call(client, 'list_approvals', { status: 'pending' })
    outputs += listed.text
    expect(listed.data).toMatchObject({
      total: 1,
      approvals: [
        {
          id: mine,
          tool: 'update_invoice_draft',
          status: 'pending',
          adminUrl: `${ORIGIN}/admin/approvals/${mine}`,
        },
      ],
    })
    expect(
      (await call(client, 'list_approvals', { status: 'done' })).data.total,
    ).toBe(0)
  })

  it('list expired requests as expired', async () => {
    const id = await ask(await CASES['invoice notes']())
    await db
      .update(schema.mcpApprovals)
      .set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(schema.mcpApprovals.id, id))
    const { data } = await call(client, 'get_approval', { id })
    expect(data.approval.status).toBe('expired')
    expect(await countPendingApprovals(db, new Date())).toBe(0)
  })

  it('are available to a key with no areas', async () => {
    const { key } = await createApiKey(db, {
      name: 'None',
      permissions: noPermissions,
    })
    const result = await call(await connect(key), 'list_approvals')
    expect(result.isError).toBe(false)
  })

  it('describe the change in plain words', async () => {
    const invoiceId = await addInvoice({ notes: 'Thanks' })
    const id = await ask({
      tool: 'update_invoice_draft',
      args: { id: invoiceId, paymentLink: 'https://pay.example/9' },
      applied: async () => false,
      touch: async () => {},
    })
    const row = await getApproval(db, id, new Date())
    expect(row?.summary).toEqual({
      title: `Change draft invoice T-${invoiceId}`,
      client: 'Acme',
      amount: formatMinor(500, 'LKR'),
      changes: [
        { field: 'Payment link', from: '', to: 'https://pay.example/9' },
      ],
    })
    expect(row?.reason).toBe('a payment link changes where money goes')
  })

  it('never carry a token or bank detail', async () => {
    expect(outputs.length).toBeGreaterThan(0)
    for (const secret of [SECRET, ...tokens]) {
      expect(outputs).not.toContain(secret)
    }
    expect(outputs).not.toMatch(/publicToken|keyHash|paymentInstructions/i)
    const stored = JSON.stringify(await listApprovals(db, new Date()))
    expect(stored).not.toContain(SECRET)
  })
})
