import { localToday } from '#/lib/leads'
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { readEverything } from '#/lib/api-keys'
import { createId } from '#/lib/id'
import { addDays } from '#/lib/invoices'
import { ACCESS_JWT_COOKIE, ACCESS_JWT_HEADER } from '#/server/access'
import { createApiKey } from '#/server/api-keys'
import { approveApproval, listApprovals } from '#/server/mcp-approvals'
import { listMcpWrites } from '#/server/mcp-writes'
import { executeApproved } from './execute-approval'
import { handleAccessMcp, MCP_MAX_BODY_BYTES } from './handler'
import { TOOLS } from './server'
import { ORIGIN, toolNames } from './test-client'

const URL_ = `${ORIGIN}/mcp`
const TEAM = 'team.cloudflareaccess.com'
const MCP_AUD = 'mcp-aud'
const ADMIN_AUD = 'admin-aud'
const EMAIL = 'owner@example.com'

let db: Db
let d1: D1Database
let dispose: () => Promise<void>
let privateKey: CryptoKey
let getKey: ReturnType<typeof createLocalJWKSet>

const fetcher = (() =>
  Promise.resolve(Response.json([]))) as unknown as typeof fetch

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(d1)
  dispose = test.dispose
  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey
  getKey = createLocalJWKSet({
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }],
  })
})

afterAll(() => dispose())

beforeEach(async () => {
  await db.batch([
    db.delete(schema.mcpApprovals),
    db.delete(schema.mcpWrites),
    db.delete(schema.apiKeys),
    db.delete(schema.invoiceItems),
    db.delete(schema.invoices),
    db.delete(schema.clients),
    db.delete(schema.settings),
    db
      .insert(schema.settings)
      .values({ id: 'main', businessName: 'Studio', currency: 'LKR' }),
  ])
})

const sign = (audience = MCP_AUD) =>
  new SignJWT({ email: EMAIL })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(`https://${TEAM}`)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey)

const bindings = (extra: Record<string, unknown> = {}) =>
  ({
    DB: d1,
    APP_ORIGIN: ORIGIN,
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: ADMIN_AUD,
    ACCESS_MCP_AUD: MCP_AUD,
    ...extra,
  }) as unknown as Env

const send = (request: Request, env = bindings()) =>
  handleAccessMcp(request, env, { fetcher, getKey })

const rpc = (
  headers: Record<string, string>,
  options: { env?: Env; body?: string; url?: string } = {},
) =>
  send(
    new Request(options.url ?? URL_, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-06-18',
        ...headers,
      },
      body:
        options.body ??
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    }),
    options.env,
  )

const connect = async (token: string) => {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(URL_), {
      fetch: async (url, init) => send(new Request(String(url), init)),
      requestInit: { headers: { [ACCESS_JWT_HEADER]: token } },
    }),
  )
  return client
}

const call = async (
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const result = await client.callTool({ name, arguments: args })
  return {
    isError: result.isError === true,
    data: result.structuredContent as Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  }
}

describe('/mcp through Access', () => {
  it('serves a valid token for the /mcp audience, with write everywhere', async () => {
    const client = await connect(await sign())
    expect(await toolNames(client)).toEqual(
      TOOLS.map((tool) => tool.name).sort(),
    )
    const { data } = await call(client, 'whoami')
    expect(data.key).toMatchObject({ kind: 'access', id: EMAIL })
    expect(Object.values(data.permissions)).toEqual(Array(6).fill('write'))
  })

  it('records writes as the Access login', async () => {
    const client = await connect(await sign())
    const { isError, data } = await call(client, 'create_client', {
      name: 'Jo',
    })
    expect(isError).toBe(false)
    const [write] = await listMcpWrites(db)
    expect(write).toMatchObject({
      tool: 'create_client',
      callerKind: 'access',
      callerName: `Access login (${EMAIL})`,
      targetId: data.client.id,
    })
  })

  it('stores approvals as the Access login and runs them when approved', async () => {
    const clientId = createId()
    await db.insert(schema.clients).values({ id: clientId, name: 'Jo' })
    const today = localToday(new Date(), 'Asia/Colombo')
    const client = await connect(await sign())
    const asked = await call(client, 'create_invoice_draft', {
      clientId,
      issueDate: today,
      dueDate: addDays(today, 3),
      taxRatePercent: '0',
      items: [{ description: 'Design', quantity: 1, unitPrice: '10.00' }],
      paymentLink: 'https://pay.example/access',
    })
    expect(asked.data.status).toBe('pending_approval')
    expect(await db.select().from(schema.invoices)).toHaveLength(0)

    const [request] = await listApprovals(db, new Date())
    expect(request).toMatchObject({ callerKind: 'access', callerId: EMAIL })
    const listed = await call(client, 'list_approvals')
    expect(listed.data.approvals).toHaveLength(1)

    const now = new Date()
    const outcome = await approveApproval(db, request.id, now, (approved) =>
      executeApproved(db, approved, {
        origin: ORIGIN,
        fetcher,
        now: () => now,
      }),
    )
    expect(outcome.ok).toBe(true)
    const [invoice] = await db.select().from(schema.invoices)
    expect(invoice.paymentLink).toBe('https://pay.example/access')
    expect((await listMcpWrites(db))[0]).toMatchObject({
      callerKind: 'access',
    })
  })

  it('shows an Access login no approvals made by a key', async () => {
    await db.insert(schema.mcpApprovals).values({
      tool: 'set_advance_paid',
      input: {},
      callerKind: 'key',
      callerId: createId(),
      reason: 'r',
      summary: { title: 't', client: null, amount: null, changes: [] },
      fingerprint: 'f',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })
    const client = await connect(await sign())
    expect((await call(client, 'list_approvals')).data.approvals).toEqual([])
  })

  it('refuses a token for the /admin audience', async () => {
    const response = await rpc({ [ACCESS_JWT_HEADER]: await sign(ADMIN_AUD) })
    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('refuses a token sent only in the CF_Authorization cookie', async () => {
    const response = await rpc({
      Cookie: `${ACCESS_JWT_COOKIE}=${await sign()}`,
    })
    expect(response.status).toBe(401)
  })

  it('refuses a missing or forged token, and an API key', async () => {
    const { key } = await createApiKey(db, {
      name: 'Key',
      permissions: readEverything,
    })
    for (const headers of [
      {} as Record<string, string>,
      { [ACCESS_JWT_HEADER]: 'not-a-jwt' },
      { Authorization: `Bearer ${key}` },
    ]) {
      expect((await rpc(headers)).status).toBe(401)
    }
  })

  it('does not exist without ACCESS_MCP_AUD, even for a valid token', async () => {
    const token = await sign()
    for (const ACCESS_MCP_AUD of [undefined, '']) {
      const response = await rpc(
        { [ACCESS_JWT_HEADER]: token },
        { env: bindings({ ACCESS_MCP_AUD }) },
      )
      expect(response.status).toBe(404)
    }
  })

  it('does not fall back to the /admin audience', async () => {
    const response = await rpc(
      { [ACCESS_JWT_HEADER]: await sign(ADMIN_AUD) },
      { env: bindings({ ACCESS_MCP_AUD: undefined }) },
    )
    expect(response.status).toBe(404)
  })

  it('applies the Host, Origin and body size checks', async () => {
    const token = { [ACCESS_JWT_HEADER]: await sign() }
    expect((await rpc({ ...token, Host: 'evil.example' })).status).toBe(403)
    expect(
      (await rpc({ ...token, Origin: 'https://evil.example' })).status,
    ).toBe(403)
    expect((await rpc(token, { url: 'https://evil.example/mcp' })).status).toBe(
      403,
    )
    const body = 'x'.repeat(MCP_MAX_BODY_BYTES + 1)
    expect((await rpc(token, { body })).status).toBe(413)
    expect((await rpc({}, { body })).status).toBe(401)
    const ok = await rpc({ ...token, Origin: ORIGIN })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('no-store')
    expect(ok.headers.get('access-control-allow-origin')).toBeNull()
  })
})
