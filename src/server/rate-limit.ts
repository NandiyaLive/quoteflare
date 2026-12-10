import { getPath } from 'hono/utils/url'

/**
 * Applies a Workers rate limit binding per client IP. A missing binding (local
 * dev, tests) or a missing IP allows the request.
 */
export async function isRateLimited(
  limiter: RateLimit | undefined,
  request: Request,
): Promise<boolean> {
  const ip = request.headers.get('cf-connecting-ip')
  if (!limiter || !ip) return false
  const { success } = await limiter.limit({ key: ip })
  return !success
}

export const tooManyRequests = () =>
  new Response('Too many requests.', {
    status: 429,
    headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' },
  })

/**
 * Either MCP endpoint, `/api/mcp` (keys) or `/mcp` (Access OAuth). Matches
 * the path as the API router reads it, so a percent-encoded spelling cannot
 * skip the limit.
 */
export const isMcpRequest = (request: Request) => {
  const path = getPath(request)
  return path === '/api/mcp' || path === '/mcp'
}

/** The OAuth endpoint, which `src/server.ts` serves ahead of the pages. */
export const isAccessMcpRequest = (request: Request) =>
  getPath(request) === '/mcp'

/** Matches the path as the API router reads it, like isMcpRequest. */
export const isQuoteRequest = (request: Request) =>
  request.method === 'POST' && getPath(request) === '/api/public/quote'

/**
 * The /i/ and /q/ pages. The page router percent-decodes the path and ignores
 * case, so the match does both.
 */
export const isInvoiceLinkRequest = (request: Request) =>
  /^\/[iq]\//.test(getPath(request).toLowerCase())

/** The view beacon the /i/ and /q/ pages send. It shares their limit. */
export const isViewBeaconRequest = (request: Request) =>
  request.method === 'POST' && getPath(request) === '/api/views'
