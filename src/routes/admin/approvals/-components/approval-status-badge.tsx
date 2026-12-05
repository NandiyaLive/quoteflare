import type { McpApprovalStatus } from '#/db/schema'
import { APPROVAL_STATUS_LABELS } from '#/lib/mcp-approvals'
import { Badge } from '@/components/ui/badge'

const VARIANTS = {
  pending: 'default',
  executing: 'secondary',
  done: 'secondary',
  failed: 'destructive',
  rejected: 'outline',
  expired: 'outline',
} as const

export function ApprovalStatusBadge({ status }: { status: McpApprovalStatus }) {
  return (
    <Badge variant={VARIANTS[status]}>{APPROVAL_STATUS_LABELS[status]}</Badge>
  )
}
