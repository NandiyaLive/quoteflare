import { desc, eq } from 'drizzle-orm'
import type { Db } from '#/db'
import { schema } from '#/db'
import type { McpCallerKind } from '#/db/schema'

const { mcpWrites, apiKeys } = schema

type McpWrite = {
  tool: string
  callerKind: McpCallerKind
  callerId: string
  targetId: string
}

/**
 * Records a write that already happened. A failure here is logged and not
 * thrown, because reporting the change as failed would invite a retry.
 */
export async function recordMcpWrite(db: Db, write: McpWrite, now: Date) {
  try {
    await db
      .insert(mcpWrites)
      .values({ ...write, createdAt: now.toISOString() })
  } catch (error) {
    console.error(
      `mcp write by ${write.tool} on ${write.targetId} was not recorded`,
      error,
    )
  }
}

/** The newest writes, with the name of the key that made each. */
export function listMcpWrites(db: Db, limit = 20) {
  return db
    .select({
      id: mcpWrites.id,
      tool: mcpWrites.tool,
      callerKind: mcpWrites.callerKind,
      callerName: apiKeys.name,
      targetId: mcpWrites.targetId,
      createdAt: mcpWrites.createdAt,
    })
    .from(mcpWrites)
    .leftJoin(apiKeys, eq(apiKeys.id, mcpWrites.callerId))
    .orderBy(desc(mcpWrites.createdAt), desc(mcpWrites.id))
    .limit(limit)
}

export type McpWriteRow = Awaited<ReturnType<typeof listMcpWrites>>[number]
