import type { Db } from '#/db'
import { findApiKeyCaller } from '#/server/api-keys'
import type { ApprovalOutcome, ApprovedRequest } from '#/server/mcp-approvals'
import { PendingApproval } from './approval'
import { adminUrls, ToolError } from './results'
import { TOOLS } from './server'
import { isAllowed, type ToolContext } from './tool'

type Options = { origin: string; fetcher: typeof fetch; now: () => Date }

/**
 * Runs an approved request through the tool that stored it, as the key that
 * asked. The key must still exist and hold the permissions the tool needs.
 */
export async function executeApproved(
  db: Db,
  request: ApprovedRequest,
  { origin, fetcher, now }: Options,
): Promise<ApprovalOutcome> {
  const tool = TOOLS.find((candidate) => candidate.name === request.tool)
  if (!tool) return { ok: false, error: `${request.tool} no longer exists.` }
  const caller =
    request.callerKind === 'key'
      ? await findApiKeyCaller(db, request.callerId)
      : null
  if (!caller) {
    return { ok: false, error: 'The key that asked was revoked.' }
  }
  if (!isAllowed(caller.permissions, tool.needs)) {
    return {
      ok: false,
      error: 'The key that asked no longer has the permissions this needs.',
    }
  }
  const input = tool.inputSchema.safeParse(request.input)
  if (!input.success) {
    return { ok: false, error: 'The stored input is no longer valid.' }
  }

  const approval = { fingerprint: request.fingerprint, checked: false }
  const context: ToolContext = {
    db,
    caller,
    urls: adminUrls(origin),
    fetcher,
    now,
    call: { tool: tool.name, input: request.input },
    approval,
  }
  try {
    const result = await tool.run(context, input.data)
    if (!approval.checked) {
      console.error(`approved ${tool.name} ran without checking its records`)
    }
    return { ok: true, result }
  } catch (error) {
    if (error instanceof ToolError) return { ok: false, error: error.message }
    if (error instanceof PendingApproval) {
      return { ok: false, error: 'The tool asked for approval again.' }
    }
    throw error
  }
}
