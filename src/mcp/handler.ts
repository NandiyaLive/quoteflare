import { createMcpHandler } from '@modelcontextprotocol/server'
import type { JWTVerifyGetKey } from 'jose'
import { createDb, type Db } from '#/db'
import {
  ACCESS_JWT_HEADER,
  LOCAL_HOSTS,
  verifyAccessToken,
} from '#/server/access'
import { authenticateApiKey } from '#/server/api-keys'
import { createQuoteflareMcp } from './server'
import { accessCaller, keyCaller, type McpCaller } from './tool'

// Room for a large import_catalog call.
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

type Options = {
  fetcher?: typeof fetch
  now?: () => Date
  /** Access's signing keys. Tests pass local ones. */
  getKey?: JWTVerifyGetKey
}

/** The SDK handler for one request. It builds a server for the caller each time. */
export const createQuoteflareHandler = (
  options: Parameters<typeof createQuoteflareMcp>[0],
) =>
  createMcpHandler(() => createQuoteflareMcp(options), {
    maxRequestBodySize: MCP_MAX_BODY_BYTES,
    // Nothing here publishes change events, so hold no stream open.
    maxSubscriptions: 0,
    // The message only. Request headers carry the key or token.
    onerror: (error) => console.warn('mcp request error', error.message),
  })

type Authenticate = (db: Db) => Promise<McpCaller | Response>

/**
 * The checks both endpoints share. The SDK checks nothing about the caller,
 * so `Host`, `Origin` and the caller are checked here first. The SDK then
 * enforces the body limit before it parses anything. No CORS headers are sent.
 */
async function serveMcp(
  request: Request,
  env: Env,
  authenticate: Authenticate,
  { fetcher = fetch, now = () => new Date() }: Options,
) {
  const app = env.APP_ORIGIN ? parseUrl(env.APP_ORIGIN) : null
  if (!allowedHost(request, app)) return refuse(403, 'Host not allowed.')
  if (!allowedOrigin(request, app)) return refuse(403, 'Origin not allowed.')

  const db = createDb(env.DB)
  const caller = await authenticate(db)
  if (caller instanceof Response) return caller

  const handler = createQuoteflareHandler({
    db,
    caller,
    origin: app?.origin ?? new URL(request.url).origin,
    fetcher,
    now,
  })
  const response = await handler.fetch(request)
  const uncached = new Response(response.body, response)
  uncached.headers.set('Cache-Control', 'no-store')
  return uncached
}

export function handleMcp(request: Request, env: Env, options: Options = {}) {
  const now = options.now ?? (() => new Date())
  return serveMcp(
    request,
    env,
    async (db) => {
      const key = await authenticateApiKey(
        db,
        request.headers.get('authorization'),
        now(),
      )
      return key
        ? keyCaller(key)
        : refuse(401, 'A valid API key is required.', {
            'WWW-Authenticate': 'Bearer',
          })
    },
    { ...options, now },
  )
}

/**
 * Serves `/mcp` to OAuth clients. Access Managed OAuth signs the client in,
 * then forwards each request with a JWT in `Cf-Access-Jwt-Assertion` for the
 * `/mcp` application's audience. Only that header counts: the
 * `CF_Authorization` cookie and the `/admin` audience do not. Without
 * `ACCESS_MCP_AUD` the endpoint does not exist.
 */
export async function handleAccessMcp(
  request: Request,
  env: Env,
  options: Options = {},
) {
  const audience = env.ACCESS_MCP_AUD
  if (!audience) return refuse(404, 'Not found.')
  return serveMcp(
    request,
    env,
    async () => {
      const identity = await verifyAccessToken(
        request.headers.get(ACCESS_JWT_HEADER),
        { teamDomain: env.ACCESS_TEAM_DOMAIN, audience },
        options.getKey,
      )
      return identity
        ? accessCaller(identity.email)
        : refuse(401, 'A valid Access token is required.')
    },
    options,
  )
}
