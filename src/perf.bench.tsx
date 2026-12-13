// Run with `bun run bench`. `bun run test` does not pick this file up.
import { render } from '@react-email/render'
import { afterAll, beforeAll, test } from 'vitest'
import { createDb } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { LeadDigestEmail } from '#/emails/lead-digest-email'
import { writeEverything } from '#/lib/api-keys'
import { createId } from '#/lib/id'
import { createApiKey } from '#/server/api-keys'
import { buildInvoiceEmail } from '#/server/invoice-email'
import { buildQuoteEmail } from '#/server/quote-email'
import { mcpTestClient } from '#/mcp/test-client'

let d1: D1Database
let dispose: () => Promise<void>
let client: Awaited<ReturnType<ReturnType<typeof mcpTestClient>['connect']>>
const mcp = mcpTestClient(() => d1)

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  dispose = test.dispose
  const { key } = await createApiKey(createDb(d1), {
    name: 'Bench',
    permissions: writeEverything,
  })
  client = await mcp.connect(key)
})

afterAll(() => dispose())

test('benchmarks', async ({ bench }) => {
  const results = await bench.compare(
    bench('buildInvoiceEmail', async () => {
      await buildInvoiceEmail({
        businessName: 'Acme Studio',
        number: 'INV-0042',
        total: 'LKR 125,000.00',
        dueDate: '25 December 2026',
        url: 'https://quote.example/i/0123456789abcdef0123456789abcdef',
      })
    }),
    bench('buildQuoteEmail', async () => {
      await buildQuoteEmail({
        businessName: 'Acme Studio',
        heading: 'Quote Q-0007',
        intro: 'Thanks for asking.\n\nHere is the breakdown.',
        lines: Array.from({ length: 8 }, (_, i) => ({
          description: `Service ${i + 1}`,
          quantity: 1,
          amount: 'LKR 10,000.00',
        })),
        total: 'LKR 80,000.00',
        buttonLabel: 'View quote',
        url: 'https://quote.example/q/0123456789abcdef0123456789abcdef',
        preview: 'Your quote',
      })
    }),
    // sendLeadDigest renders the same element twice inline, so the bench does too.
    bench('lead digest', async () => {
      const element = (
        <LeadDigestEmail
          businessName="Acme Studio"
          heading="12 leads due today"
          groups={[
            { title: 'Follow up', count: 7, handles: ['@a', '@b', '@c', '@d'] },
            { title: 'New', count: 5, handles: ['@e', '@f', '@g'] },
          ]}
          url="https://quote.example/admin/leads"
          preview="12 leads due today"
        />
      )
      await Promise.all([render(element), render(element, { plainText: true })])
    }),
    bench('MCP tools/list, full-permission key', async () => {
      await client.listTools()
    }),
    bench('createId', () => {
      createId()
    }),
  )

  const names = [
    'buildInvoiceEmail',
    'buildQuoteEmail',
    'lead digest',
    'MCP tools/list, full-permission key',
    'createId',
  ] as const
  const rows = names.map((name) => {
    const { latency } = results.get(name)
    return `${name.padEnd(38)} mean ${latency.mean.toFixed(4)} ms   p50 ${latency.p50.toFixed(4)} ms   p99 ${latency.p99.toFixed(4)} ms   max ${latency.max.toFixed(3)} ms`
  })
  console.log(`\n${rows.join('\n')}\n`)
})
