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
 * Matches the path as the API router reads it, so a percent-encoded spelling
 * cannot skip the limit.
 */
export const isMcpRequest = (request: Request) =>
  getPath(request) === '/api/mcp'

/** Matches the path as the API router reads it, like isMcpRequest. */
export const isQuoteRequest = (request: Request) =>
  request.method === 'POST' && getPath(request) === '/api/public/quote'

/**
 * The /i/ and /q/ pages. The page router percent-decodes the path and ignores
 * case, so the match does both.
 */
export const isInvoiceLinkRequest = (request: Request) =>
  /^\/[iq]\//.test(getPath(request).toLowerCase())
