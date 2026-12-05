import type { McpApprovalSummary } from '#/db/schema'
import { fingerprintOf } from '#/lib/mcp-approvals'
import { requestApproval } from '#/server/mcp-approvals'
import { ToolError } from './results'
import type { ToolContext } from './tool'

/** A stored request, returned to the model instead of the tool's result. */
export class PendingApproval extends Error {
  constructor(readonly result: Record<string, unknown>) {
    super('pending approval')
  }
}

type Gate = {
  /** From `approvalReason`. Null lets the write run at once. */
  reason: string | null
  /** The records the write touches, as read before it. */
  records: unknown
  /**
   * Why the write would fail, or null. It runs before a request is stored,
   * and at approval after the records are compared, so a changed record is
   * reported as changed.
   */
  check?: () => string | null | Promise<string | null>
  /** The change in plain words, for the owner. Built only when needed. */
  summary: () => McpApprovalSummary | Promise<McpApprovalSummary>
}

/**
 * Every tool that can need approval calls this before it writes, whatever
 * the reason. With a reason, the call is stored as a request and the tool
 * stops. When the owner approves, the tool runs again with the stored input
 * and this checks that the records are as they were at the request.
 */
export async function requireApproval(context: ToolContext, gate: Gate) {
  const { approval } = context
  if (approval) {
    approval.checked = true
    if ((await fingerprintOf(gate.records)) !== approval.fingerprint) {
      throw new ToolError(
        'The records this request touches changed after it was made, so nothing was run. Ask again if the change is still wanted.',
      )
    }
  }
  const problem = (await gate.check?.()) ?? null
  if (problem) throw new ToolError(problem)
  if (approval || gate.reason === null) return

  const now = context.now()
  const { id, expiresAt } = await requestApproval(
    context.db,
    {
      tool: context.call.tool,
      input: context.call.input,
      callerKind: context.caller.kind,
      callerId: context.caller.id,
      reason: gate.reason,
      summary: await gate.summary(),
      fingerprint: await fingerprintOf(gate.records),
    },
    now,
  )
  throw new PendingApproval({
    status: 'pending_approval',
    message: `This change needs the owner's approval because ${gate.reason}. Nothing has changed yet. The owner approves or rejects it in the admin, and it expires at ${expiresAt}. get_approval shows whether it ran. Do not ask again while it is pending.`,
    approval: {
      id,
      reason: gate.reason,
      expiresAt,
      adminUrl: context.urls.record('approval', id),
    },
  })
}
