import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createId } from '#/lib/id'

const migrationsDir = join(import.meta.dirname, '../../drizzle')

let mf: Miniflare
let d1: D1Database

const apply = async (file: string) => {
  const statements = readFileSync(join(migrationsDir, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)
  await d1.batch(statements.map((s) => d1.prepare(s)))
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response(null) } }',
    d1Databases: { DB: createId() },
  })
  d1 = await mf.getD1Database('DB')
})

afterAll(() => mf.dispose())

describe('extending an existing database', () => {
  it('keeps services and options and fills the new columns with defaults', async () => {
    await apply('0000_create_schema.sql')
    const serviceId = createId()
    const optionId = createId()
    await d1.batch([
      d1
        .prepare(
          'insert into services (id, name, unit_price, sort_order) values (?, ?, ?, ?)',
        )
        .bind(serviceId, 'Existing', 4999, 0),
      d1
        .prepare(
          "insert into service_options (id, service_id, name, modifier_type, modifier_value) values (?, ?, 'Opt', 'flat', 500)",
        )
        .bind(optionId, serviceId),
    ])

    await apply('0001_extend_services.sql')

    const service = await d1
      .prepare('select * from services where id = ?')
      .bind(serviceId)
      .first()
    expect(service).toMatchObject({
      name: 'Existing',
      unit_price: 4999,
      category_id: null,
      note: '',
      pricing_mode: 'fixed',
      billing: 'one_time',
      min_quantity: 1,
      max_quantity: null,
      quantity_step: 1,
      taxable: 1,
      estimated_days_min: null,
      estimated_days_max: null,
    })
    const option = await d1
      .prepare('select * from service_options where id = ?')
      .bind(optionId)
      .first()
    expect(option).toMatchObject({ name: 'Opt', group_id: null, active: 1 })
  })
})

describe('widening the quote statuses', () => {
  it('keeps quotes and the rows that reference them', async () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
    const target = files.findIndex((f) => f.startsWith('0020_'))
    // 0000 to 0002 already ran in the first test's database, so use a new one.
    const fresh = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response(null) } }',
      d1Databases: { DB: createId() },
    })
    const db = await fresh.getD1Database('DB')
    const run = async (file: string) => {
      const statements = readFileSync(join(migrationsDir, file), 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean)
      await db.batch(statements.map((s) => db.prepare(s)))
    }
    for (const file of files.slice(0, target)) await run(file)

    const quoteId = createId()
    const clientId = createId()
    const invoiceId = createId()
    await db.batch([
      db
        .prepare(
          "insert into quotes (id, contact_name, contact_email, selection, total, status) values (?, 'Jo', 'jo@example.com', '[]', 100, 'converted')",
        )
        .bind(quoteId),
      db
        .prepare("insert into clients (id, name) values (?, 'Jo')")
        .bind(clientId),
      db
        .prepare(
          "insert into invoices (id, number, client_id, source_quote_id, issue_date, due_date, currency) values (?, 'INV-1', ?, ?, '2026-01-01', '2026-01-15', 'USD')",
        )
        .bind(invoiceId, clientId, quoteId),
      db
        .prepare(
          "insert into email_log (id, quote_id, type, to_address, status) values (?, ?, 'quote_confirmation', 'jo@example.com', 'sent')",
        )
        .bind(createId(), quoteId),
    ])

    await run(files[target])

    expect(
      await db
        .prepare('select * from quotes where id = ?')
        .bind(quoteId)
        .first(),
    ).toMatchObject({
      status: 'converted',
      number: null,
      public_token: null,
      valid_until: null,
    })
    expect(
      await db
        .prepare('select source_quote_id from invoices where id = ?')
        .bind(invoiceId)
        .first(),
    ).toEqual({ source_quote_id: quoteId })
    expect(
      await db
        .prepare('select count(*) as n from email_log where quote_id = ?')
        .bind(quoteId)
        .first(),
    ).toEqual({ n: 1 })
    await db
      .prepare("update quotes set status = 'accepted' where id = ?")
      .bind(quoteId)
      .run()
    await fresh.dispose()
  })
})

describe('adding the quote source', () => {
  it('marks existing quotes as calculator requests and accepts created events', async () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
    const target = files.findIndex((f) => f.startsWith('0022_'))
    const fresh = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response(null) } }',
      d1Databases: { DB: createId() },
    })
    const db = await fresh.getD1Database('DB')
    const run = async (file: string) => {
      const statements = readFileSync(join(migrationsDir, file), 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean)
      await db.batch(statements.map((s) => db.prepare(s)))
    }
    for (const file of files.slice(0, target)) await run(file)

    const quoteId = createId()
    await db.batch([
      db
        .prepare(
          "insert into quotes (id, contact_name, contact_email, selection, total) values (?, 'Jo', 'jo@example.com', '[]', 100)",
        )
        .bind(quoteId),
      db
        .prepare(
          "insert into quote_events (id, quote_id, type) values (?, ?, 'received')",
        )
        .bind(createId(), quoteId),
    ])

    await run(files[target])

    expect(
      await db
        .prepare('select source from quotes where id = ?')
        .bind(quoteId)
        .first(),
    ).toEqual({ source: 'calculator' })
    expect(
      await db
        .prepare('select type from quote_events where quote_id = ?')
        .bind(quoteId)
        .all(),
    ).toMatchObject({ results: [{ type: 'received' }] })
    await db
      .prepare(
        "insert into quote_events (id, quote_id, type) values (?, ?, 'created')",
      )
      .bind(createId(), quoteId)
      .run()
    await expect(
      db
        .prepare("update quotes set source = 'other' where id = ?")
        .bind(quoteId)
        .run(),
    ).rejects.toThrow()
    await fresh.dispose()
  })
})

describe('adding leads', () => {
  const migrate = async () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
    const target = files.findIndex((f) => f.startsWith('0025_'))
    const fresh = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response(null) } }',
      d1Databases: { DB: createId() },
    })
    const db = await fresh.getD1Database('DB')
    const run = async (file: string) => {
      const statements = readFileSync(join(migrationsDir, file), 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean)
      await db.batch(statements.map((s) => db.prepare(s)))
    }
    for (const file of files.slice(0, target)) await run(file)
    return { fresh, db, run, file: files[target] }
  }

  it('keeps the settings row, defaults the new columns and enforces the checks', async () => {
    const { fresh, db, run, file } = await migrate()
    await db
      .prepare(
        "insert into settings (id, business_name, send_reminders) values ('main', 'Acme', 1)",
      )
      .run()

    await run(file)

    expect(
      await db.prepare("select * from settings where id = 'main'").first(),
    ).toMatchObject({
      business_name: 'Acme',
      send_reminders: 1,
      lead_opener_template: '',
      lead_follow_up_template: '',
      lead_max_follow_ups: 2,
      send_lead_digest: 1,
    })

    const leadId = createId()
    const insertLead = (id: string) =>
      db
        .prepare(
          "insert into leads (id, platform, handle, profile_url, profile_key) values (?, 'instagram', 'a', 'https://x', 'instagram:a')",
        )
        .bind(id)
    await insertLead(leadId).run()
    expect(
      await db.prepare('select * from leads where id = ?').bind(leadId).first(),
    ).toMatchObject({
      status: 'saved',
      next_action_on: null,
      follow_ups: 0,
      unseen_checks: 0,
      close_reason: null,
    })
    await expect(insertLead(createId()).run()).rejects.toThrow()
    await expect(
      db
        .prepare("update leads set status = 'lost' where id = ?")
        .bind(leadId)
        .run(),
    ).rejects.toThrow()
    await expect(
      db
        .prepare("update leads set platform = 'myspace' where id = ?")
        .bind(leadId)
        .run(),
    ).rejects.toThrow()
    await expect(
      db
        .prepare("update leads set close_reason = 'rude' where id = ?")
        .bind(leadId)
        .run(),
    ).rejects.toThrow()

    await db
      .prepare(
        "insert into lead_events (id, lead_id, type) values (?, ?, 'saved')",
      )
      .bind(createId(), leadId)
      .run()
    await expect(
      db
        .prepare(
          "insert into lead_events (id, lead_id, type) values (?, ?, 'ghosted')",
        )
        .bind(createId(), leadId)
        .run(),
    ).rejects.toThrow()
    await db.exec('PRAGMA foreign_keys = ON')
    await db.prepare('delete from leads where id = ?').bind(leadId).run()
    expect(
      await db.prepare('select count(*) as n from lead_events').first(),
    ).toEqual({ n: 0 })
    await fresh.dispose()
  })
})

describe('push subscriptions migration', () => {
  it('creates the table with a unique endpoint', async () => {
    await apply('0026_push_subscriptions.sql')
    const insert = (endpoint: string) =>
      d1
        .prepare(
          "insert into push_subscriptions (id, endpoint, p256dh, auth) values (?, ?, 'k', 'a')",
        )
        .bind(createId(), endpoint)
        .run()
    await insert('https://push.example.test/a')
    await expect(insert('https://push.example.test/a')).rejects.toThrow()
    const row = await d1
      .prepare('select * from push_subscriptions')
      .first<Record<string, unknown>>()
    expect(row).toMatchObject({ user_agent: '', last_pushed_on: null })
  })
})

describe('api keys migration', () => {
  it('creates the table with a unique key hash', async () => {
    await apply('0027_add_api_keys.sql')
    const insert = (hash: string) =>
      d1
        .prepare(
          "insert into api_keys (id, name, key_hash, prefix, permissions) values (?, 'Laptop', ?, 'qf_abcdefgh', '{}')",
        )
        .bind(createId(), hash)
        .run()
    await insert('hash-a')
    await expect(insert('hash-a')).rejects.toThrow()
    const row = await d1
      .prepare('select * from api_keys')
      .first<Record<string, unknown>>()
    expect(row).toMatchObject({ last_used_at: null, revoked_at: null })
    expect(row?.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })
})

describe('mcp writes migration', () => {
  it('creates the table and limits the caller kind', async () => {
    await apply('0028_add_mcp_writes.sql')
    const insert = (kind: string) =>
      d1
        .prepare(
          "insert into mcp_writes (id, tool, caller_kind, caller_id, target_id) values (?, 'create_client', ?, 'k', 't')",
        )
        .bind(createId(), kind)
        .run()
    await insert('key')
    await insert('access')
    await expect(insert('cron')).rejects.toThrow()
    const row = await d1
      .prepare('select * from mcp_writes')
      .first<Record<string, unknown>>()
    expect(row?.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })
})

describe('mcp approvals migration', () => {
  it('creates the table, defaults to pending and limits the status', async () => {
    await apply('0029_add_mcp_approvals.sql')
    const insert = (status: string | null, kind = 'key') =>
      d1
        .prepare(
          `insert into mcp_approvals (id, tool, input, caller_kind, caller_id, reason, summary, fingerprint, expires_at${status ? ', status' : ''}) values (?, 'set_advance_paid', '{}', ?, 'k', 'r', '{}', 'f', '2030-01-01T00:00:00.000Z'${status ? ', ?' : ''})`,
        )
        .bind(createId(), kind, ...(status ? [status] : []))
        .run()
    await insert(null)
    for (const status of [
      'executing',
      'done',
      'failed',
      'rejected',
      'expired',
    ]) {
      await insert(status)
    }
    await expect(insert('maybe')).rejects.toThrow()
    await expect(insert(null, 'cron')).rejects.toThrow()
    const row = await d1
      .prepare('select * from mcp_approvals order by rowid limit 1')
      .first<Record<string, unknown>>()
    expect(row).toMatchObject({ status: 'pending', decided_at: null })
    expect(row?.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })
})

describe('invoice polish migration', () => {
  it('keeps invoices, items and quote events and adds the new columns', async () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
    const target = files.findIndex((f) => f.startsWith('0031_'))
    const fresh = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response(null) } }',
      d1Databases: { DB: createId() },
    })
    const db = await fresh.getD1Database('DB')
    const run = async (file: string) => {
      const statements = readFileSync(join(migrationsDir, file), 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean)
      await db.batch(statements.map((s) => db.prepare(s)))
    }
    for (const file of files.slice(0, target)) await run(file)

    const quoteId = createId()
    const clientId = createId()
    const invoiceId = createId()
    const itemId = createId()
    await db.batch([
      db
        .prepare(
          "insert into quotes (id, contact_name, contact_email, selection, total, status) values (?, 'Jo', 'jo@example.com', '[]', 100, 'converted')",
        )
        .bind(quoteId),
      db
        .prepare(
          "insert into quote_events (id, quote_id, type) values (?, ?, 'converted')",
        )
        .bind(createId(), quoteId),
      db
        .prepare("insert into clients (id, name) values (?, 'Jo')")
        .bind(clientId),
      db
        .prepare(
          "insert into invoices (id, number, client_id, source_quote_id, status, issue_date, due_date, currency) values (?, 'INV-1', ?, ?, 'paid', '2026-01-01', '2026-01-15', 'LKR')",
        )
        .bind(invoiceId, clientId, quoteId),
      db
        .prepare(
          "insert into invoice_items (id, invoice_id, description, quantity, unit_price) values (?, ?, 'Site', 1, 100)",
        )
        .bind(itemId, invoiceId),
    ])

    await run(files[target])

    expect(
      await db
        .prepare('select * from invoices where id = ?')
        .bind(invoiceId)
        .first(),
    ).toMatchObject({
      status: 'paid',
      source_quote_id: quoteId,
      paid_on: null,
      payment_method: null,
      payment_reference: '',
      viewed_at: null,
      last_viewed_at: null,
      view_count: 0,
    })
    expect(
      await db
        .prepare('select details from invoice_items where id = ?')
        .bind(itemId)
        .first(),
    ).toEqual({ details: '' })
    expect(
      await db
        .prepare(
          'select viewed_at, last_viewed_at, view_count from quotes where id = ?',
        )
        .bind(quoteId)
        .first(),
    ).toEqual({ viewed_at: null, last_viewed_at: null, view_count: 0 })
    expect(
      await db
        .prepare('select type from quote_events where quote_id = ?')
        .bind(quoteId)
        .all(),
    ).toMatchObject({ results: [{ type: 'converted' }] })

    await db
      .prepare(
        "insert into quote_events (id, quote_id, type) values (?, ?, 'viewed')",
      )
      .bind(createId(), quoteId)
      .run()
    await db
      .prepare(
        "update invoices set payment_method = 'bank_transfer' where id = ?",
      )
      .bind(invoiceId)
      .run()
    await expect(
      db
        .prepare("update invoices set payment_method = 'crypto' where id = ?")
        .bind(invoiceId)
        .run(),
    ).rejects.toThrow()
    await expect(
      db
        .prepare(
          "insert into invoice_events (id, invoice_id, type) values (?, ?, 'refunded')",
        )
        .bind(createId(), invoiceId)
        .run(),
    ).rejects.toThrow()

    await db
      .prepare(
        "insert into invoice_events (id, invoice_id, type) values (?, ?, 'paid')",
      )
      .bind(createId(), invoiceId)
      .run()
    await db.batch([
      db
        .prepare('delete from invoice_items where invoice_id = ?')
        .bind(invoiceId),
      db.prepare('delete from invoices where id = ?').bind(invoiceId),
    ])
    expect(
      await db.prepare('select count(*) as n from invoice_events').first(),
    ).toEqual({ n: 0 })
    await fresh.dispose()
  })
})

describe('platform polish migration', () => {
  it('fills the time zone, phones and schedule ends on existing rows', async () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
    const target = files.findIndex((f) => f.startsWith('0032_'))
    const fresh = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response(null) } }',
      d1Databases: { DB: createId() },
    })
    const db = await fresh.getD1Database('DB')
    const run = async (file: string) => {
      const statements = readFileSync(join(migrationsDir, file), 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean)
      await db.batch(statements.map((s) => db.prepare(s)))
    }
    for (const file of files.slice(0, target)) await run(file)

    const clientId = createId()
    const quoteId = createId()
    const scheduleId = createId()
    await db.batch([
      db.prepare(
        "insert into settings (id, business_name) values ('main', 'Studio')",
      ),
      db
        .prepare("insert into clients (id, name) values (?, 'Jo')")
        .bind(clientId),
      db
        .prepare(
          "insert into quotes (id, contact_name, contact_email, selection, total) values (?, 'Jo', 'jo@example.com', '[]', 100)",
        )
        .bind(quoteId),
      db
        .prepare(
          "insert into recurring_schedules (id, client_id, items, interval, next_run_date) values (?, ?, '[]', 'monthly', '2027-01-01')",
        )
        .bind(scheduleId, clientId),
    ])

    await run(files[target])

    expect(await db.prepare('select time_zone from settings').first()).toEqual({
      time_zone: 'Asia/Colombo',
    })
    expect(
      await db
        .prepare('select phone from clients where id = ?')
        .bind(clientId)
        .first(),
    ).toEqual({ phone: '' })
    expect(
      await db
        .prepare('select contact_phone from quotes where id = ?')
        .bind(quoteId)
        .first(),
    ).toEqual({ contact_phone: '' })
    expect(
      await db
        .prepare(
          'select active, end_date, max_runs, run_count from recurring_schedules where id = ?',
        )
        .bind(scheduleId)
        .first(),
    ).toEqual({ active: 1, end_date: null, max_runs: null, run_count: 0 })
    await fresh.dispose()
  })
})
