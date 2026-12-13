import { createFileRoute, Link } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { CircleDotIcon, EyeIcon, SearchIcon } from 'lucide-react'
import { useMemo } from 'react'
import PageHeader from '@/components/common/page-header'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/data-table/data-table'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DataTableToolbar } from '@/components/data-table/data-table-toolbar'
import { useDataTable } from '@/hooks/use-data-table'
import type { DataTableFeatures } from '@/lib/data-table-features'
import { mcpApprovalStatuses } from '#/db/schema'
import { APPROVAL_STATUS_LABELS } from '#/lib/mcp-approvals'
import {
  getApprovals,
  type AdminApproval,
} from '#/server/mcp-approvals-actions'
import { ApprovalStatusBadge } from './-components/approval-status-badge'
import { Moment } from '@/components/common/date-text'
import { formatDatesInText } from '#/lib/format'
import { adminHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/approvals/')({
  head: () => adminHead('Approvals'),
  // New requests arrive from outside the browser, so always load again.
  staleTime: 0,
  loader: () => getApprovals(),
  component: ApprovalsPage,
})

function ApprovalsPage() {
  const approvals = Route.useLoaderData()

  const columns = useMemo<ColumnDef<DataTableFeatures, AdminApproval>[]>(
    () => [
      {
        id: 'change',
        accessorFn: (row) =>
          `${row.summary.title} ${row.summary.client ?? ''} ${row.tool}`,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Change" />
        ),
        cell: ({ row }) => (
          <div className="flex max-w-md min-w-48 flex-col gap-0.5 whitespace-normal">
            <Link
              to="/admin/approvals/$approvalId"
              params={{ approvalId: row.original.id }}
              className="font-medium underline-offset-4 hover:underline"
            >
              {formatDatesInText(row.original.summary.title)}
            </Link>
            <span className="text-xs text-muted-foreground">
              Needs approval because {row.original.reason}
            </span>
          </div>
        ),
        meta: {
          label: 'Change',
          placeholder: 'Search changes',
          variant: 'text',
          icon: SearchIcon,
        },
        enableColumnFilter: true,
      },
      {
        id: 'amount',
        accessorFn: (row) => row.summary.amount ?? '',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Amount" />
        ),
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {row.original.summary.amount}
          </span>
        ),
        meta: { label: 'Amount' },
      },
      {
        id: 'key',
        accessorFn: (row) => row.callerName ?? row.callerKind,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Asked by" />
        ),
        meta: { label: 'Asked by' },
      },
      {
        id: 'createdAt',
        accessorKey: 'createdAt',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Asked" />
        ),
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            <Moment at={row.original.createdAt} />
          </span>
        ),
        meta: { label: 'Asked' },
      },
      {
        id: 'status',
        accessorFn: (row) => APPROVAL_STATUS_LABELS[row.status],
        enableSorting: false,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Status" />
        ),
        cell: ({ row }) => <ApprovalStatusBadge status={row.original.status} />,
        meta: {
          label: 'Status',
          variant: 'multiSelect',
          icon: CircleDotIcon,
          options: mcpApprovalStatuses.map((status) => ({
            label: APPROVAL_STATUS_LABELS[status],
            value: APPROVAL_STATUS_LABELS[status],
          })),
        },
        enableColumnFilter: true,
      },
      {
        id: 'actions',
        size: 60,
        enableSorting: false,
        enableHiding: false,
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button
              variant="outline"
              size="icon-sm"
              nativeButton={false}
              aria-label={`Review ${formatDatesInText(row.original.summary.title)}`}
              render={
                <Link
                  to="/admin/approvals/$approvalId"
                  params={{ approvalId: row.original.id }}
                />
              }
            >
              <EyeIcon />
            </Button>
          </div>
        ),
      },
    ],
    [],
  )

  const { table } = useDataTable({
    data: approvals,
    columns,
    mode: 'client',
    getRowId: (approval) => approval.id,
    initialState: {
      pagination: { pageSize: 20, pageIndex: 0 },
      columnFilters: [
        { id: 'status', value: [APPROVAL_STATUS_LABELS.pending] },
      ],
    },
  })

  return (
    <>
      <PageHeader
        title="Approvals"
        description="Changes that agents asked for. Each one runs only when you approve it, and expires after 24 hours."
      />
      <DataTable
        table={table}
        empty={<p>No pending approvals. Requests from agents appear here.</p>}
      >
        <DataTableToolbar table={table} />
      </DataTable>
    </>
  )
}
