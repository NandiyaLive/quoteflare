import {
  createFileRoute,
  Link,
  notFound,
  useRouter,
} from '@tanstack/react-router'
import { CircleAlertIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import BackButton from '@/components/common/back-button'
import { useConfirm } from '@/components/common/confirm-dialog'
import PageHeader from '@/components/common/page-header'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { callAction } from '#/lib/action-errors'
import {
  approveApprovalAction,
  getApprovalDetail,
  rejectApprovalAction,
} from '#/server/mcp-approvals-actions'
import { ApprovalStatusBadge } from '../-components/approval-status-badge'
import { Moment } from '@/components/common/date-text'
import { formatDatesInText } from '#/lib/format'
import { adminHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/approvals/$approvalId/')({
  staticData: { breadcrumb: 'Request' },
  staleTime: 0,
  loader: async ({ params }) => {
    const approval = await getApprovalDetail({ data: params.approvalId })
    if (!approval) throw notFound()
    return { approval, crumb: approval.summary.title }
  },
  head: ({ loaderData }) =>
    adminHead(formatDatesInText(loaderData?.crumb ?? 'Request')),
  notFoundComponent: () => (
    <p className="text-muted-foreground">This request does not exist.</p>
  ),
  component: ApprovalPage,
})

function Value({ text }: { text: string }) {
  return text === '' ? (
    <span className="text-muted-foreground">None</span>
  ) : (
    <span className="wrap-break-word whitespace-pre-line">
      {formatDatesInText(text)}
    </span>
  )
}

function Detail({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <p className="font-medium">{label}</p>
      <div className="text-muted-foreground">{children}</div>
    </div>
  )
}

function ApprovalPage() {
  const { approval } = Route.useLoaderData()
  const router = useRouter()
  const { confirm, dialog } = useConfirm()
  const [busy, setBusy] = useState(false)
  const pending = approval.status === 'pending'
  const { summary } = approval
  const { error, recordUrl } = approval

  const decide = async (approve: boolean) => {
    const ok = await confirm(
      approve
        ? {
            title: 'Approve this change?',
            description: `${formatDatesInText(summary.title)}. It runs now, as ${approval.callerKind === 'access' ? 'your Access login' : `the key "${approval.callerName ?? approval.callerKind}"`}. Nothing is emailed by this step.`,
            confirmLabel: 'Approve',
            destructive: false,
          }
        : {
            title: 'Reject this change?',
            description:
              'Nothing changes. The agent sees that you rejected it.',
            confirmLabel: 'Reject',
          },
    )
    if (!ok) return
    setBusy(true)
    const result = await callAction(
      () =>
        (approve ? approveApprovalAction : rejectApprovalAction)({
          data: { id: approval.id },
        }),
      'Could not save your decision. Try again.',
    )
    setBusy(false)
    if (result?.ok) toast.success(approve ? 'Change made.' : 'Rejected.')
    else if (result) toast.error(result.error)
    await router.invalidate()
  }

  return (
    <>
      <PageHeader
        back={
          <BackButton link={<Link to="/admin/approvals" />}>
            Back to approvals
          </BackButton>
        }
        title={formatDatesInText(summary.title)}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <ApprovalStatusBadge status={approval.status} />
            Needs approval because {approval.reason}.
          </span>
        }
      >
        {pending && (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void decide(false)}
            >
              Reject
            </Button>
            <Button disabled={busy} onClick={() => void decide(true)}>
              Approve
            </Button>
          </>
        )}
      </PageHeader>

      {error && (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>The change was not made</AlertTitle>
          <AlertDescription>{formatDatesInText(error)}</AlertDescription>
        </Alert>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Change</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Field</TableHead>
                  <TableHead>Before</TableHead>
                  <TableHead>After</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.changes.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={3}
                      className="h-24 text-center text-muted-foreground"
                    >
                      No field changes.
                    </TableCell>
                  </TableRow>
                )}
                {summary.changes.map((change) => (
                  <TableRow key={change.field}>
                    <TableCell className="align-top font-medium">
                      {change.field}
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <Value text={change.from} />
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <Value text={change.to} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            {summary.client !== null && (
              <Detail label="Client">{summary.client}</Detail>
            )}
            {summary.amount !== null && (
              <Detail label="Amount">
                <span className="tabular-nums">{summary.amount}</span>
              </Detail>
            )}
            <Detail label="Asked by">
              {approval.callerName ?? approval.callerKind}, with{' '}
              <code className="font-mono text-xs">{approval.tool}</code>
            </Detail>
            <Detail label="Asked">
              <Moment at={approval.createdAt} />
            </Detail>
            {pending ? (
              <Detail label="Expires">
                <Moment at={approval.expiresAt} />
              </Detail>
            ) : (
              approval.decidedAt && (
                <Detail label="Decided">
                  <Moment at={approval.decidedAt} />
                </Detail>
              )
            )}
            {recordUrl && (
              <Detail label="Result">
                <a
                  href={recordUrl}
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  Open the changed record
                </a>
              </Detail>
            )}
          </CardContent>
        </Card>
      </div>
      {dialog}
    </>
  )
}
