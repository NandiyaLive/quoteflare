import { and, desc, eq, gt, lte, sql } from 'drizzle-orm'
import type { Db } from '#/db'
import { schema } from '#/db'
import type { McpApprovalSummary, McpCallerKind } from '#/db/schema'
import { APPROVAL_LIFETIME_MS } from '#/lib/mcp-approvals'

const { mcpApprovals, apiKeys } = schema

type NewRequest = {
  tool: string
  input: Record<string, unknown>
  callerKind: McpCallerKind
  callerId: string
  reason: string
  summary: McpApprovalSummary
  fingerprint: string
}

/** Stores a write that waits for the owner. Nothing else changes. */
export async function requestApproval(db: Db, request: NewRequest, now: Date) {
  const [row] = await db
    .insert(mcpApprovals)
    .values({
      ...request,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + APPROVAL_LIFETIME_MS).toISOString(),
    })
    .returning({ id: mcpApprovals.id, expiresAt: mcpApprovals.expiresAt })
  return row
}

/** Marks pending requests past their time as expired. */
export async function expireApprovals(db: Db, now: Date) {
  await db
    .update(mcpApprovals)
    .set({ status: 'expired' })
    .where(
      and(
        eq(mcpApprovals.status, 'pending'),
        lte(mcpApprovals.expiresAt, now.toISOString()),
      ),
    )
}

const columns = {
  id: mcpApprovals.id,
  tool: mcpApprovals.tool,
  input: mcpApprovals.input,
  callerKind: mcpApprovals.callerKind,
  callerId: mcpApprovals.callerId,
  callerName: apiKeys.name,
  reason: mcpApprovals.reason,
  summary: mcpApprovals.summary,
  fingerprint: mcpApprovals.fingerprint,
  status: mcpApprovals.status,
  result: mcpApprovals.result,
  createdAt: mcpApprovals.createdAt,
  expiresAt: mcpApprovals.expiresAt,
  decidedAt: mcpApprovals.decidedAt,
}

const selectApprovals = (db: Db) =>
  db
    .select(columns)
    .from(mcpApprovals)
    .leftJoin(apiKeys, eq(apiKeys.id, mcpApprovals.callerId))

/** Every request, newest first. `callerId` limits it to one key's. */
export async function listApprovals(db: Db, now: Date, callerId?: string) {
  await expireApprovals(db, now)
  return selectApprovals(db)
    .where(
      callerId === undefined ? undefined : eq(mcpApprovals.callerId, callerId),
    )
    .orderBy(desc(mcpApprovals.createdAt), desc(mcpApprovals.id))
}

export type ApprovalRow = Awaited<ReturnType<typeof listApprovals>>[number]

/** One request, or null. With `callerId`, only that key's own. */
export async function getApproval(
  db: Db,
  id: string,
  now: Date,
  callerId?: string,
): Promise<ApprovalRow | null> {
  await expireApprovals(db, now)
  const [row] = await selectApprovals(db)
    .where(
      and(
        eq(mcpApprovals.id, id),
        callerId === undefined
          ? undefined
          : eq(mcpApprovals.callerId, callerId),
      ),
    )
    .limit(1)
  return row ?? null
}

/** Requests still waiting, for the sidebar. */
export async function countPendingApprovals(db: Db, now: Date) {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(mcpApprovals)
    .where(
      and(
        eq(mcpApprovals.status, 'pending'),
        gt(mcpApprovals.expiresAt, now.toISOString()),
      ),
    )
  return row?.count ?? 0
}

type Decision = { ok: true } | { ok: false; error: string }

/** Why a request that is no longer pending cannot be decided. */
async function notPending(
  db: Db,
  id: string,
  now: Date,
): Promise<{ ok: false; error: string }> {
  const row = await getApproval(db, id, now)
  if (!row) return { ok: false, error: 'Request not found.' }
  const error = {
    pending: 'The request is still pending. Try again.',
    executing: 'The request was already approved and is running.',
    done: 'The request was already approved.',
    failed: 'The request was already approved, and it failed.',
    rejected: 'The request was already rejected.',
    expired: 'The request expired. Ask the agent again if it is still wanted.',
  }[row.status]
  return { ok: false, error }
}

export async function rejectApproval(
  db: Db,
  id: string,
  now: Date,
): Promise<Decision> {
  const rejected = await db
    .update(mcpApprovals)
    .set({ status: 'rejected', decidedAt: now.toISOString() })
    .where(
      and(
        eq(mcpApprovals.id, id),
        eq(mcpApprovals.status, 'pending'),
        gt(mcpApprovals.expiresAt, now.toISOString()),
      ),
    )
    .returning({ id: mcpApprovals.id })
  return rejected.length > 0 ? { ok: true } : notPending(db, id, now)
}

export type ApprovalOutcome =
  { ok: true; result: Record<string, unknown> } | { ok: false; error: string }

export type ApprovedRequest = Pick<
  ApprovalRow,
  'id' | 'tool' | 'input' | 'callerKind' | 'callerId' | 'fingerprint'
>

/**
 * Claims a pending request with a conditional update, so a second approval
 * finds it taken and runs nothing. `execute` then runs the stored input, and
 * its outcome is kept on the row.
 */
export async function approveApproval(
  db: Db,
  id: string,
  now: Date,
  execute: (request: ApprovedRequest) => Promise<ApprovalOutcome>,
): Promise<ApprovalOutcome> {
  const [claimed] = await db
    .update(mcpApprovals)
    .set({ status: 'executing', decidedAt: now.toISOString() })
    .where(
      and(
        eq(mcpApprovals.id, id),
        eq(mcpApprovals.status, 'pending'),
        gt(mcpApprovals.expiresAt, now.toISOString()),
      ),
    )
    .returning({
      id: mcpApprovals.id,
      tool: mcpApprovals.tool,
      input: mcpApprovals.input,
      callerKind: mcpApprovals.callerKind,
      callerId: mcpApprovals.callerId,
      fingerprint: mcpApprovals.fingerprint,
    })
  if (!claimed) {
    return notPending(db, id, now)
  }

  let outcome: ApprovalOutcome
  try {
    outcome = await execute(claimed)
  } catch (error) {
    console.error(`approved mcp request ${id} failed`, error)
    outcome = { ok: false, error: 'Something went wrong.' }
  }
  await db
    .update(mcpApprovals)
    .set(
      outcome.ok
        ? { status: 'done', result: outcome.result }
        : { status: 'failed', result: { error: outcome.error } },
    )
    .where(eq(mcpApprovals.id, id))
  return outcome
}
