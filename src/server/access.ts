import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from 'jose'
import type { JSONWebKeySet, JWTVerifyGetKey } from 'jose'

export const ACCESS_JWT_HEADER = 'Cf-Access-Jwt-Assertion'
export const ACCESS_JWT_COOKIE = 'CF_Authorization'

export type AccessConfig = {
  teamDomain?: string
  audience?: string
  devEmail?: string
}

export type AdminIdentity = { email: string }

export const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

const keySets = new Map<string, JWTVerifyGetKey>()

function keySetFor(teamDomain: string): JWTVerifyGetKey {
  let keys = keySets.get(teamDomain)
  if (!keys) {
    keys = createRemoteJWKSet(
      new URL(`https://${teamDomain}/cdn-cgi/access/certs`),
    )
    keySets.set(teamDomain, keys)
  }
  return keys
}

export const CERTS_CACHE_SECONDS = 3600
/** The least time between two fetches that a key id missing from the stored set can cause. */
const CERTS_COOLDOWN_MS = 30_000

/** The part of the Cache API the key store uses, so tests can pass a fake. */
export type CertsCache = Pick<Cache, 'match' | 'put'>

type StoredKeys = { jwks: JSONWebKeySet; getKey: JWTVerifyGetKey; at: number }
const stored = new Map<string, StoredKeys>()
const lastFetch = new Map<string, number>()

const defaultCertsCache = (): CertsCache | undefined =>
  typeof caches === 'undefined'
    ? undefined
    : (caches as unknown as { default: Cache }).default

const hasKey = (jwks: JSONWebKeySet, kid: unknown) =>
  typeof kid === 'string' && jwks.keys.some((key) => key.kid === kid)

/** Forgets what this isolate holds. For tests. */
export function resetAccessKeys() {
  stored.clear()
  lastFetch.clear()
  keySets.clear()
}

/**
 * Looks up Access's signing keys for a token. A new isolate would fetch the
 * certs before it could check its first token, so the keys are kept in the
 * Cache API for an hour. A key id the stored set does not have (Access rotated
 * its keys) causes one refetch, at most once every 30 seconds. If the fetch
 * fails, `createRemoteJWKSet` is the fallback.
 */
export function accessKeysFor(
  teamDomain: string,
  options: {
    cache?: CertsCache
    fetcher?: typeof fetch
    now?: () => number
  } = {},
): JWTVerifyGetKey {
  const now = options.now ?? Date.now
  const fetcher = options.fetcher ?? fetch
  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`

  const remember = (entry: StoredKeys): StoredKeys => {
    stored.set(teamDomain, entry)
    return entry
  }

  return async (header, token) => {
    const cache = options.cache ?? defaultCertsCache()
    let entry = stored.get(teamDomain)
    if (entry && now() - entry.at > CERTS_CACHE_SECONDS * 1000)
      entry = undefined

    if (!entry && cache) {
      try {
        const hit = await cache.match(new Request(certsUrl))
        if (hit) {
          const jwks = (await hit.json()) as JSONWebKeySet
          entry = remember({ jwks, getKey: createLocalJWKSet(jwks), at: now() })
        }
      } catch {
        entry = undefined
      }
    }

    if (entry && hasKey(entry.jwks, header.kid))
      return entry.getKey(header, token)

    const last = lastFetch.get(teamDomain)
    if (last === undefined || now() - last > CERTS_COOLDOWN_MS) {
      lastFetch.set(teamDomain, now())
      try {
        const response = await fetcher(certsUrl)
        if (response.ok) {
          const body = await response.text()
          const jwks = JSON.parse(body) as JSONWebKeySet
          if (Array.isArray(jwks.keys)) {
            const fresh = remember({
              jwks,
              getKey: createLocalJWKSet(jwks),
              at: now(),
            })
            if (cache) {
              await cache.put(
                new Request(certsUrl),
                new Response(body, {
                  headers: {
                    'Content-Type': 'application/json',
                    'Cache-Control': `public, max-age=${CERTS_CACHE_SECONDS}`,
                  },
                }),
              )
            }
            return fresh.getKey(header, token)
          }
        }
      } catch {
        // Fall through to the remote key set.
      }
    }
    return keySetFor(teamDomain)(header, token)
  }
}

// Access only adds the header to paths its application covers (/admin/*).
// Server function calls go to /_serverFn/*, so they carry the same JWT only in
// the CF_Authorization cookie.
function accessToken(request: Request): string | null {
  const header = request.headers.get(ACCESS_JWT_HEADER)
  if (header) return header
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=')
    if (name === ACCESS_JWT_COOKIE) return value.join('=') || null
  }
  return null
}

export async function authenticateAdmin(
  request: Request,
  config: AccessConfig,
  getKey?: JWTVerifyGetKey,
): Promise<AdminIdentity | null> {
  // Never trust the dev identity once Access is configured.
  if (
    config.devEmail &&
    !config.teamDomain &&
    LOCAL_HOSTS.has(new URL(request.url).hostname)
  ) {
    return { email: config.devEmail }
  }
  return verifyAccessToken(accessToken(request), config, getKey)
}

/**
 * The identity in an Access JWT, or null. It must be signed by the team's
 * keys, issued by the team and meant for `config.audience`. Takes no cookie
 * and no dev identity, so a caller that reads only the header can use it.
 */
export async function verifyAccessToken(
  token: string | null,
  config: Pick<AccessConfig, 'teamDomain' | 'audience'>,
  getKey?: JWTVerifyGetKey,
): Promise<AdminIdentity | null> {
  if (!token || !config.teamDomain || !config.audience) return null

  try {
    const { payload } = await jwtVerify(
      token,
      getKey ?? accessKeysFor(config.teamDomain),
      {
        issuer: `https://${config.teamDomain}`,
        audience: config.audience,
        algorithms: ['RS256'],
      },
    )
    return typeof payload.email === 'string' && payload.email
      ? { email: payload.email }
      : null
  } catch {
    return null
  }
}
