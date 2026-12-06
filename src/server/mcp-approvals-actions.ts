import { createServerFn } from '@tanstack/react-start'
import { getRequestUrl } from '@tanstack/react-start/server'
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { createDb } from '#/db'
import { executeApproved } from '#/mcp/execute-approval'
import { requireAdmin } from './admin-middleware'
import { mcpCallerName } from './mcp-writes'
import {
  approveApproval,
  countPendingApprovals,
  getApproval,
  listApprovals,
  rejectApproval,
  type ApprovalRow,
} from './mcp-approvals'

const approvalIdSchema = z.strictObject({ id: z.string().min(1).max(64) })

/**
 * The path of the first admin link in a tool's result, to open what changed.
 * Only the path, so the link stays on the host the admin is using.
 */
function recordUrl(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null
  for (const [key, child] of Object.entries(value)) {
    if (key === 'adminUrl' && typeof child === 'string') {
      return new URL(child).pathname
    }
    const found = recordUrl(child)
    if (found) return found
  }
  return null
}

/**
 * What the admin pages show: the summary, plus why a failed request failed
 * or a link to what a done one changed.
 */
const forAdmin = (row: ApprovalRow) => ({
  id: row.id,
  tool: row.tool,
  callerKind: row.callerKind,
  callerName: mcpCallerName({
    callerKind: row.callerKind,
    callerId: row.callerId,
    keyName: row.callerName,
  }),
  reason: row.reason,
  summary: row.summary,
  status: row.status,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
  decidedAt: row.decidedAt,
  error:
    row.status === 'failed' && typeof row.result?.error === 'string'
      ? row.result.error
      : null,
  recordUrl: row.status === 'done' ? recordUrl(row.result) : null,
})

export type AdminApproval = ReturnType<typeof forAdmin>

export const getApprovals = createServerFn()
  .middleware([requireAdmin])
  .handler(async () =>
    (await listApprovals(createDb(env.DB), new Date())).map(forAdmin),
  )

export const getApprovalDetail = createServerFn()
  .validator((input: unknown) => String(input).slice(0, 64))
  .middleware([requireAdmin])
  .handler(async ({ data }) => {
    const row = await getApproval(createDb(env.DB), data, new Date())
    return row ? forAdmin(row) : null
  })

export const getPendingApprovalCount = createServerFn()
  .middleware([requireAdmin])
  .handler(() => countPendingApprovals(createDb(env.DB), new Date()))

export const approveApprovalAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => approvalIdSchema.parse(input))
  .middleware([requireAdmin])
  .handler(async ({ data }) => {
    const db = createDb(env.DB)
    const now = () => new Date()
    const origin = env.APP_ORIGIN || getRequestUrl().origin
    const outcome = await approveApproval(db, data.id, now(), (request) =>
      executeApproved(db, request, { origin, fetcher: fetch, now }),
    )
    return outcome.ok
      ? { ok: true as const }
      : { ok: false as const, error: outcome.error }
  })

export const rejectApprovalAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => approvalIdSchema.parse(input))
  .middleware([requireAdmin])
  .handler(({ data }) => rejectApproval(createDb(env.DB), data.id, new Date()))
