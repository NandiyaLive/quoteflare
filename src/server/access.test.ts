import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ACCESS_JWT_COOKIE,
  ACCESS_JWT_HEADER,
  accessKeysFor,
  authenticateAdmin,
  resetAccessKeys,
} from './access'

const teamDomain = 'team.cloudflareaccess.com'
const audience = 'aud-123'
const config = { teamDomain, audience }

let privateKey: CryptoKey
let otherPrivateKey: CryptoKey
let getKey: ReturnType<typeof createLocalJWKSet>

const sign = (
  key: CryptoKey,
  claims: { email?: string; iss?: string; aud?: string; exp?: string } = {},
) =>
  new SignJWT({ email: claims.email ?? 'me@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(claims.iss ?? `https://${teamDomain}`)
    .setAudience(claims.aud ?? audience)
    .setIssuedAt()
    .setExpirationTime(claims.exp ?? '5m')
    .sign(key)

const requestWith = (token?: string, url = 'https://quote.example.com/admin') =>
  new Request(url, token ? { headers: { [ACCESS_JWT_HEADER]: token } } : {})

beforeAll(async () => {
  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey
  otherPrivateKey = (await generateKeyPair('RS256')).privateKey
  getKey = createLocalJWKSet({
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }],
  })
})

describe('authenticateAdmin', () => {
  it('returns the email from a valid token', async () => {
    const token = await sign(privateKey)
    expect(await authenticateAdmin(requestWith(token), config, getKey)).toEqual(
      { email: 'me@example.com' },
    )
  })

  it('accepts the token from the CF_Authorization cookie', async () => {
    const token = await sign(privateKey)
    const request = new Request('https://quote.example.com/_serverFn/abc', {
      headers: { Cookie: `theme=dark; ${ACCESS_JWT_COOKIE}=${token}` },
    })
    expect(await authenticateAdmin(request, config, getKey)).toEqual({
      email: 'me@example.com',
    })
  })

  it('rejects a missing header', async () => {
    expect(await authenticateAdmin(requestWith(), config, getKey)).toBeNull()
  })

  it('rejects a tampered payload', async () => {
    const [h, , s] = (await sign(privateKey)).split('.')
    const forged = btoa(
      JSON.stringify({
        email: 'evil@example.com',
        iss: `https://${teamDomain}`,
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 300,
      }),
    ).replace(/=+$/, '')
    expect(
      await authenticateAdmin(
        requestWith(`${h}.${forged}.${s}`),
        config,
        getKey,
      ),
    ).toBeNull()
  })

  it('rejects a token signed by another key', async () => {
    const token = await sign(otherPrivateKey)
    expect(
      await authenticateAdmin(requestWith(token), config, getKey),
    ).toBeNull()
  })

  it('rejects the wrong audience, issuer, or an expired token', async () => {
    for (const claims of [
      { aud: 'other' },
      { iss: 'https://evil.cloudflareaccess.com' },
      { exp: '-1m' },
    ]) {
      const token = await sign(privateKey, claims)
      expect(
        await authenticateAdmin(requestWith(token), config, getKey),
      ).toBeNull()
    }
  })

  it('rejects garbage and an unconfigured audience', async () => {
    expect(
      await authenticateAdmin(requestWith('not-a-jwt'), config, getKey),
    ).toBeNull()
    const token = await sign(privateKey)
    expect(
      await authenticateAdmin(requestWith(token), { teamDomain }, getKey),
    ).toBeNull()
  })

  it('uses the dev email only on localhost', async () => {
    const dev = { devEmail: 'dev@example.test' }
    expect(
      await authenticateAdmin(
        requestWith(undefined, 'http://localhost:3000/admin'),
        dev,
        getKey,
      ),
    ).toEqual({ email: 'dev@example.test' })
    expect(await authenticateAdmin(requestWith(), dev, getKey)).toBeNull()
  })

  it('ignores the dev identity when a team domain is configured', async () => {
    const request = new Request('http://localhost:3000/admin')
    expect(
      await authenticateAdmin(
        request,
        { ...config, devEmail: 'dev@example.test' },
        getKey,
      ),
    ).toBeNull()
  })
})

describe('accessKeysFor', () => {
  let jwks: { keys: unknown[] }
  const fakeCache = () => {
    const map = new Map<string, string>()
    return {
      map,
      match: async (request: Request) => {
        const body = map.get(request.url)
        return body ? new Response(body) : undefined
      },
      put: async (request: Request, response: Response) => {
        map.set(request.url, await response.text())
      },
    }
  }

  beforeEach(async () => {
    resetAccessKeys()
    const pair = await generateKeyPair('RS256')
    privateKey = pair.privateKey
    jwks = {
      keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }],
    }
  })

  it('verifies without fetching when the keys are in the cache', async () => {
    const cache = fakeCache()
    cache.map.set(
      `https://${teamDomain}/cdn-cgi/access/certs`,
      JSON.stringify(jwks),
    )
    const fetcher = vi.fn()
    const keys = accessKeysFor(teamDomain, { cache, fetcher })
    const token = await sign(privateKey)
    expect(await authenticateAdmin(requestWith(token), config, keys)).toEqual({
      email: 'me@example.com',
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('fetches once on an empty cache, stores the keys and reuses them', async () => {
    const cache = fakeCache()
    const fetcher = vi.fn(async () => new Response(JSON.stringify(jwks)))
    const token = await sign(privateKey)
    expect(
      await authenticateAdmin(
        requestWith(token),
        config,
        accessKeysFor(teamDomain, { cache, fetcher }),
      ),
    ).toEqual({ email: 'me@example.com' })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(cache.map.size).toBe(1)

    // A new isolate has no memory but finds the stored copy.
    resetAccessKeys()
    await authenticateAdmin(
      requestWith(token),
      config,
      accessKeysFor(teamDomain, { cache, fetcher }),
    )
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('refetches once when the key id is not in the cached set', async () => {
    const cache = fakeCache()
    cache.map.set(
      `https://${teamDomain}/cdn-cgi/access/certs`,
      JSON.stringify({ keys: [] }),
    )
    const fetcher = vi.fn(async () => new Response(JSON.stringify(jwks)))
    const keys = accessKeysFor(teamDomain, { cache, fetcher })
    const token = await sign(privateKey)
    expect(await authenticateAdmin(requestWith(token), config, keys)).toEqual({
      email: 'me@example.com',
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('does not refetch for every unknown key id', async () => {
    const cache = fakeCache()
    const fetcher = vi.fn(async () => new Response(JSON.stringify(jwks)))
    const keys = accessKeysFor(teamDomain, { cache, fetcher, now: () => 1000 })
    const forged = await new SignJWT({ email: 'x@example.com' })
      .setProtectedHeader({ alg: 'RS256', kid: 'unknown' })
      .setIssuer(`https://${teamDomain}`)
      .setAudience(audience)
      .setExpirationTime('5m')
      .sign(privateKey)
    for (let i = 0; i < 5; i++) {
      expect(
        await authenticateAdmin(requestWith(forged), config, keys),
      ).toBeNull()
    }
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
