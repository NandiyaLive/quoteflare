import { describe, expect, it, vi } from 'vitest'
import {
  isAccessMcpRequest,
  isInvoiceLinkRequest,
  isMcpRequest,
  isQuoteRequest,
  isRateLimited,
  tooManyRequests,
} from './rate-limit'

const limiter = (success: boolean) =>
  ({ limit: vi.fn(async () => ({ success })) }) as unknown as RateLimit & {
    limit: ReturnType<typeof vi.fn>
  }

const request = (ip?: string) =>
  new Request('https://example.test/i/token', {
    headers: ip ? { 'cf-connecting-ip': ip } : {},
  })

describe('isRateLimited', () => {
  it('keys the limit on the client IP', async () => {
    const binding = limiter(true)
    expect(await isRateLimited(binding, request('203.0.113.7'))).toBe(false)
    expect(binding.limit).toHaveBeenCalledWith({ key: '203.0.113.7' })
  })

  it('reports a request over the limit', async () => {
    expect(await isRateLimited(limiter(false), request('203.0.113.7'))).toBe(
      true,
    )
  })

  it('allows the request without a binding or an IP', async () => {
    const binding = limiter(false)
    expect(await isRateLimited(undefined, request('203.0.113.7'))).toBe(false)
    expect(await isRateLimited(binding, request())).toBe(false)
    expect(binding.limit).not.toHaveBeenCalled()
  })
})

describe('tooManyRequests', () => {
  it('returns an uncached 429 with Retry-After', () => {
    const response = tooManyRequests()
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('60')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })
})

describe('isMcpRequest', () => {
  const at = (path: string) =>
    isMcpRequest(new Request(`https://example.test${path}`))

  it('matches the endpoint however it is spelled', () => {
    expect(at('/api/mcp')).toBe(true)
    expect(at('/api/mcp?x=1')).toBe(true)
    expect(at('/api/%6Dcp')).toBe(true)
  })

  it('matches the OAuth endpoint too', () => {
    expect(at('/mcp')).toBe(true)
    expect(at('/%6Dcp?x=1')).toBe(true)
  })

  it('leaves other paths alone', () => {
    expect(at('/api/mcp-other')).toBe(false)
    expect(at('/api/public/quote')).toBe(false)
    expect(at('/mcp/other')).toBe(false)
    expect(at('/admin')).toBe(false)
  })
})

describe('isAccessMcpRequest', () => {
  const at = (path: string) =>
    isAccessMcpRequest(new Request(`https://example.test${path}`))

  it('matches only /mcp, however it is spelled', () => {
    expect(at('/mcp')).toBe(true)
    expect(at('/mcp?x=1')).toBe(true)
    expect(at('/%6Dcp')).toBe(true)
    expect(at('/api/mcp')).toBe(false)
    expect(at('/mcp/other')).toBe(false)
    expect(at('/mcpx')).toBe(false)
  })
})

describe('isQuoteRequest', () => {
  const at = (path: string, method = 'POST') =>
    isQuoteRequest(new Request(`https://example.test${path}`, { method }))

  it('matches the endpoint however it is spelled', () => {
    expect(at('/api/public/quote')).toBe(true)
    expect(at('/api/public/quote?x=1')).toBe(true)
    expect(at('/api/public/%71uote')).toBe(true)
    expect(at('/api/%70ublic/quot%65')).toBe(true)
  })

  it('leaves other paths and methods alone', () => {
    expect(at('/api/public/quote', 'OPTIONS')).toBe(false)
    expect(at('/api/public/quote-other')).toBe(false)
    expect(at('/api/public/services')).toBe(false)
  })
})

describe('isInvoiceLinkRequest', () => {
  const at = (path: string) =>
    isInvoiceLinkRequest(new Request(`https://example.test${path}`))

  it('matches invoice and quote links however they are spelled', () => {
    expect(at('/i/token')).toBe(true)
    expect(at('/q/token')).toBe(true)
    expect(at('/%69/token')).toBe(true)
    expect(at('/%71/token')).toBe(true)
    // The page router ignores case.
    expect(at('/I/token')).toBe(true)
    expect(at('/%51/token')).toBe(true)
    // A malformed escape later in the path does not stop the decoding.
    expect(at('/%69/token%FF')).toBe(true)
  })

  it('leaves other paths alone', () => {
    expect(at('/')).toBe(false)
    expect(at('/invoices/token')).toBe(false)
    // An encoded slash stays inside its segment for the router too.
    expect(at('/i%2Ftoken')).toBe(false)
  })
})
