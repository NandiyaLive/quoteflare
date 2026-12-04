// Test helpers: the MCP client and raw requests over the real transport.
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { createApi } from '#/api/app'

export const ORIGIN = 'https://quote.example'
export const URL_ = `${ORIGIN}/api/mcp`

// Stands in for Frankfurter.
const fetcher = (() =>
  Promise.resolve(
    Response.json([{ quote: 'USD', rate: 0.0033 }]),
  )) as unknown as typeof fetch

export const toolNames = async (client: Client) =>
  (await client.listTools()).tools.map((tool) => tool.name).sort()

/** `d1` is read on each request, because a test database opens later. */
export function mcpTestClient(d1: () => D1Database) {
  const bindings = (extra: Record<string, unknown> = {}) =>
    ({ DB: d1(), APP_ORIGIN: ORIGIN, ...extra }) as unknown as Env

  const send = (url: string, init?: RequestInit, env = bindings()) =>
    createApi({ fetcher }).request(url, init, env)

  const connect = async (key: string, pin?: string) => {
    const client = new Client(
      { name: 'test', version: '1.0.0' },
      pin ? { versionNegotiation: { mode: { pin } } } : {},
    )
    await client.connect(
      new StreamableHTTPClientTransport(new URL(URL_), {
        fetch: async (url, init) => send(String(url), init),
        requestInit: { headers: { Authorization: `Bearer ${key}` } },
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
    const [first] = result.content as { text: string }[]
    return {
      isError: result.isError === true,
      text: first.text,
      data: result.structuredContent as Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
    }
  }

  return { bindings, send, connect, call }
}
