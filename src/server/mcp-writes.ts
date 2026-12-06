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

/**
 * How the admin names a caller: the key's name, or the email of an Access
 * login, whose ID is that email.
 */
export const mcpCallerName = (row: {
  callerKind: McpCallerKind
  callerId: string
  keyName: string | null
}) =>
  row.callerKind === 'access' ? `Access login (${row.callerId})` : row.keyName

/** The newest writes, with the name of the caller that made each. */
export async function listMcpWrites(db: Db, limit = 20) {
  const rows = await db
    .select({
      id: mcpWrites.id,
      tool: mcpWrites.tool,
      callerKind: mcpWrites.callerKind,
      callerId: mcpWrites.callerId,
      keyName: apiKeys.name,
      targetId: mcpWrites.targetId,
      createdAt: mcpWrites.createdAt,
    })
    .from(mcpWrites)
    .leftJoin(apiKeys, eq(apiKeys.id, mcpWrites.callerId))
    .orderBy(desc(mcpWrites.createdAt), desc(mcpWrites.id))
    .limit(limit)
  return rows.map(({ callerId, keyName, ...row }) => ({
    ...row,
    callerName: mcpCallerName({
      callerKind: row.callerKind,
      callerId,
      keyName,
    }),
  }))
}

export type McpWriteRow = Awaited<ReturnType<typeof listMcpWrites>>[number]
