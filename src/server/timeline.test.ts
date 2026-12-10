import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { mergeTimeline } from '#/lib/timeline'
import { getInvoiceTimeline, getQuoteTimeline } from './timeline'

let db: Db
let dispose: () => Promise<void>

beforeAll(async () => {
  const test = await createTestD1()
  db = createDb(test.d1)
  dispose = test.dispose
})
afterAll(() => dispose())

beforeEach(async () => {
  await db.delete(schema.emailLog)
  await db.delete(schema.invoices)
  await db.delete(schema.quotes)
  await db.delete(schema.clients)
})

describe('mergeTimeline', () => {
  it('puts events and emails newest first and leaves out pending emails', () => {
    const entries = mergeTimeline(
      [
        {
          id: 'e2',
          type: 'viewed',
          detail: '',
          createdAt: '2026-12-10T09:00:00.000Z',
        },
        {
          id: 'e1',
          type: 'created',
          detail: '',
          createdAt: '2026-12-10T07:00:00.000Z',
        },
      ],
      [
        {
          id: 'm1',
          type: 'invoice',
          toAddress: 'jo@example.test',
          status: 'delivered',
          error: null,
          createdAt: '2026-12-10T08:00:00.000Z',
        },
        {
          id: 'm2',
          type: 'due_soon',
          toAddress: 'jo@example.test',
          status: 'pending',
          error: null,
          createdAt: '2026-12-10T10:00:00.000Z',
        },
      ],
    )
    expect(entries.map((entry) => entry.id)).toEqual(['e2', 'm1', 'e1'])
    expect(entries[1]).toEqual({
      kind: 'email',
      id: 'm1',
      type: 'invoice',
      to: 'jo@example.test',
      status: 'delivered',
      error: null,
      createdAt: '2026-12-10T08:00:00.000Z',
    })
  })
})

describe('getInvoiceTimeline and getQuoteTimeline', () => {
  it("merges each record's own events and email log rows", async () => {
    const [client] = await db
      .insert(schema.clients)
      .values({ name: 'Jo' })
      .returning()
    const [invoice, other] = await db
      .insert(schema.invoices)
      .values([
        {
          number: 'INV-2026-0001',
          clientId: client.id,
          issueDate: '2026-12-01',
          dueDate: '2026-12-15',
          currency: 'LKR',
        },
        {
          number: 'INV-2026-0002',
          clientId: client.id,
          issueDate: '2026-12-01',
          dueDate: '2026-12-15',
          currency: 'LKR',
        },
      ])
      .returning()
    const [quote] = await db
      .insert(schema.quotes)
      .values({
        contactName: 'Sam',
        contactEmail: 'sam@example.test',
        selection: [],
        total: 0,
        status: 'sent',
      })
      .returning()
    await db.insert(schema.invoiceEvents).values([
      {
        invoiceId: invoice.id,
        type: 'created',
        createdAt: '2026-12-01T08:00:00.000Z',
      },
      {
        invoiceId: invoice.id,
        type: 'emailed',
        createdAt: '2026-12-02T08:00:00.000Z',
      },
      {
        invoiceId: other.id,
        type: 'created',
        createdAt: '2026-12-03T08:00:00.000Z',
      },
    ])
    await db.insert(schema.quoteEvents).values({
      quoteId: quote.id,
      type: 'viewed',
      createdAt: '2026-12-04T08:00:00.000Z',
    })
    await db.insert(schema.emailLog).values([
      {
        invoiceId: invoice.id,
        type: 'invoice',
        toAddress: 'jo@example.test',
        status: 'bounced',
        createdAt: '2026-12-02T08:00:01.000Z',
      },
      {
        invoiceId: invoice.id,
        type: 'overdue_3',
        toAddress: 'jo@example.test',
        status: 'failed',
        error: 'Rejected',
        createdAt: '2026-12-18T03:30:00.000Z',
      },
      {
        quoteId: quote.id,
        type: 'quote_link',
        toAddress: 'sam@example.test',
        status: 'delivered',
        createdAt: '2026-12-03T08:00:00.000Z',
      },
    ])

    const invoiceTimeline = await getInvoiceTimeline(db, invoice.id)
    expect(
      invoiceTimeline.map((entry) =>
        entry.kind === 'email' ? `${entry.type}:${entry.status}` : entry.type,
      ),
    ).toEqual(['overdue_3:failed', 'invoice:bounced', 'emailed', 'created'])

    const quoteTimeline = await getQuoteTimeline(db, quote.id)
    expect(
      quoteTimeline.map((entry) =>
        entry.kind === 'email' ? `${entry.type}:${entry.status}` : entry.type,
      ),
    ).toEqual(['viewed', 'quote_link:delivered'])
  })
})
