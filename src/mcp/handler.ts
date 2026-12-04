import { createMcpHandler } from '@modelcontextprotocol/server'
import { createDb } from '#/db'
import { LOCAL_HOSTS } from '#/server/access'
import { authenticateApiKey } from '#/server/api-keys'
import { createQuoteflareMcp } from './server'

// A 1 MB logo is about 1.4 MB as base64.
export const MCP_MAX_BODY_BYTES = 1.5 * 1024 * 1024

const parseUrl = (value: string) => {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

/**
 * The `Host` must be the app's own. Loopback names pass only when the request
 * URL is itself loopback, which is local development.
 */
function allowedHost(request: Request, app: URL | null) {
  const url = new URL(request.url)
  const host = parseUrl(
    `${app?.protocol ?? url.protocol}//${request.headers.get('host') ?? url.host}`,
  )
  if (!host) return false
  if (app && host.host === app.host) return true
  return LOCAL_HOSTS.has(url.hostname) && LOCAL_HOSTS.has(host.hostname)
}

/** Clients outside a browser send no `Origin`. A browser must be on the app. */
function allowedOrigin(request: Request, app: URL | null) {
  const origin = request.headers.get('origin')
  if (origin === null) return true
  if (app && origin === app.origin) return true
  const parsed = parseUrl(origin)
  return Boolean(
    parsed &&
    LOCAL_HOSTS.has(new URL(request.url).hostname) &&
    LOCAL_HOSTS.has(parsed.hostname),
  )
}

const refuse = (status: number, error: string, headers?: HeadersInit) =>
  Response.json(
    { error },
    { status, headers: { 'Cache-Control': 'no-store', ...headers } },
  )

type Options = { fetcher?: typeof fetch; now?: () => Date }

/**
 * Serves `/api/mcp`. The SDK checks nothing about the caller, so `Host`,
 * `Origin` and the key are checked here first. The SDK then enforces the body
 * limit before it parses anything. No CORS headers are sent.
 */
export async function handleMcp(
  request: Request,
  env: Env,
  { fetcher = fetch, now = () => new Date() }: Options = {},
) {
  const app = env.APP_ORIGIN ? parseUrl(env.APP_ORIGIN) : null
  if (!allowedHost(request, app)) return refuse(403, 'Host not allowed.')
  if (!allowedOrigin(request, app)) return refuse(403, 'Origin not allowed.')

  const db = createDb(env.DB)
  const caller = await authenticateApiKey(
    db,
    request.headers.get('authorization'),
    now(),
  )
  if (!caller) {
    return refuse(401, 'A valid API key is required.', {
      'WWW-Authenticate': 'Bearer',
    })
  }

  const handler = createMcpHandler(
    () =>
      createQuoteflareMcp({
        db,
        caller,
        origin: app?.origin ?? new URL(request.url).origin,
        fetcher,
        now,
      }),
    {
      maxRequestBodySize: MCP_MAX_BODY_BYTES,
      // Nothing here publishes change events, so hold no stream open.
      maxSubscriptions: 0,
      // The message only. Request headers carry the key.
      onerror: (error) => console.warn('mcp request error', error.message),
    },
  )
  const response = await handler.fetch(request)
  const uncached = new Response(response.body, response)
  uncached.headers.set('Cache-Control', 'no-store')
  return uncached
}
