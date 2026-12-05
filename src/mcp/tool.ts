import type { ToolAnnotations } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Db } from '#/db'
import {
  hasPermission,
  type ApiArea,
  type ApiLevel,
  type ApiPermissions,
} from '#/lib/api-keys'
import type { authenticateApiKey } from '#/server/api-keys'
import type { AdminUrls } from './results'

export type McpCaller = NonNullable<
  Awaited<ReturnType<typeof authenticateApiKey>>
>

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
