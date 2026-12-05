import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// No tool sends email, and neither does approving a request. This follows
// every import from the MCP server and the approval code, and checks that
// none of the modules reached calls the two functions that email clients.

const src = join(import.meta.dirname, '..')

const ENTRIES = [
  'mcp/server.ts',
  'mcp/handler.ts',
  'mcp/execute-approval.ts',
  'server/mcp-approvals.ts',
]
const SENDERS = /\b(sendInvoiceEmail|sendQuoteToClient)\s*\(/

function resolve(from: string, specifier: string) {
  let base: string
  if (specifier.startsWith('#/')) base = join(src, specifier.slice(2))
  else if (specifier.startsWith('.')) base = join(dirname(from), specifier)
  else return null
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
  ]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate)) return candidate
  }
  return null
}

function reachable() {
  const seen = new Set<string>()
  const queue = ENTRIES.map((entry) => join(src, entry))
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(
      /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]/g,
    )) {
      const next = resolve(file, match[1])
      if (next) queue.push(next)
    }
  }
  return [...seen].map((file) => relative(src, file))
}

describe('tools and approvals', () => {
  const files = reachable()

  it('follow the imports into the domain code', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'mcp/tools/invoices.ts',
        'server/invoices.ts',
        'server/quotes.ts',
        'server/recurring.ts',
      ]),
    )
  })

  it('never call sendInvoiceEmail or sendQuoteToClient', () => {
    const callers = files.filter((file) =>
      SENDERS.test(readFileSync(join(src, file), 'utf8')),
    )
    expect(callers).toEqual([])
    expect(files).not.toContain('server/invoice-email.tsx')
    expect(files).not.toContain('server/quote-email.tsx')
  })
})
