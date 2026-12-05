import type { ToolAnnotations } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Db } from '#/db'
import type { McpCallerKind } from '#/db/schema'
import {
  hasPermission,
  writeEverything,
  type ApiArea,
  type ApiLevel,
  type ApiPermissions,
} from '#/lib/api-keys'
import type { AdminUrls } from './results'

/** Who is calling: an API key on `/api/mcp`, or an Access login on `/mcp`. */
export type McpCaller = {
  kind: McpCallerKind
  /** The key's ID, or the email of the Access login. */
  id: string
  name: string
  permissions: ApiPermissions
}

type KeyRow = { id: string; name: string; permissions: ApiPermissions }

export const keyCaller = (key: KeyRow): McpCaller => ({ kind: 'key', ...key })

/** An Access login is the owner, so it has write on every area. */
export const accessCaller = (email: string): McpCaller => ({
  kind: 'access',
  id: email,
  name: `Access login (${email})`,
  permissions: { ...writeEverything },
})

export type ToolContext = {
  db: Db
  caller: McpCaller
  urls: AdminUrls
  fetcher: typeof fetch
  now: () => Date
  /** The tool being run and its input, which an approval request stores. */
  call: { tool: string; input: Record<string, unknown> }
  /** Set when the owner approved this call. See `requireApproval`. */
  approval?: { fingerprint: string; checked: boolean }
}

type Need = readonly [ApiArea, Exclude<ApiLevel, 'none'>]

/** `all` must every one hold (an empty list means any key). `any` needs one. */
export type ToolNeeds = { all: readonly Need[] } | { any: readonly Need[] }

export const isAllowed = (permissions: ApiPermissions, needs: ToolNeeds) => {
  const holds = ([area, level]: Need) => hasPermission(permissions, area, level)
  return 'all' in needs ? needs.all.every(holds) : needs.any.some(holds)
}

export type Tool = {
  name: string
  title: string
  description: string
  needs: ToolNeeds
  annotations: ToolAnnotations
  inputSchema: z.ZodObject
  run: (
    context: ToolContext,
    input: unknown,
  ) => Promise<Record<string, unknown>>
}

/** Ties the handler's input type to the schema, then forgets it for the list. */
export function defineTool<Schema extends z.ZodObject>(
  tool: Omit<Tool, 'inputSchema' | 'run'> & {
    inputSchema: Schema
    run: (
      context: ToolContext,
      input: z.output<Schema>,
    ) => Promise<Record<string, unknown>>
  },
): Tool {
  return tool as unknown as Tool
}

export const noInput = z.strictObject({})
