import { createFileRoute, Link } from '@tanstack/react-router'
import { getInvoices } from '#/server/invoices-actions'
import { useMemo } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { CircleDotIcon, PlusIcon, SearchIcon } from 'lucide-react'
import PageHeader from '@/components/common/page-header'
import {
  HIDE_LAST_VIEWED,
  lastViewedColumn,
} from '@/components/common/last-viewed-column'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/data-table/data-table'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DataTableToolbar } from '@/components/data-table/data-table-toolbar'
import { useDataTable } from '@/hooks/use-data-table'
import type { DataTableFeatures } from '@/lib/data-table-features'
import { formatDay } from '@/lib/format'
import { useToday } from '@/components/common/date-text'
import { ConvertedAmount } from '@/components/common/converted-amount'
import { formatMinor } from '#/lib/decimal'
import { dueRelative, INVOICE_STATUS_OPTIONS } from '#/lib/invoices'
import type { InvoiceListRow } from '#/server/invoices'
import { InvoiceStatusBadge } from './-components/invoice-status-badge'
import { adminHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/invoices/')({
  head: () => adminHead('Invoices'),
  loader: () => getInvoices(),
  component: InvoicesPage,
})

function InvoicesPage() {
  const invoices = Route.useLoaderData()
  const today = useToday()
  const columns = useMemo<ColumnDef<DataTableFeatures, InvoiceListRow>[]>(
    () => [
      {
        id: 'number',
        accessorFn: (invoice) =>
          `${invoice.number} ${invoice.clientName} ${invoice.clientCompany}`,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Number" />
        ),
        cell: ({ row }) => (
          <Link
            to="/admin/invoices/$invoiceId"
            params={{ invoiceId: row.original.id }}
            className="font-medium underline-offset-4 hover:underline"
          >
            {row.original.number}
          </Link>
        ),
        meta: {
          label: 'Number',
          placeholder: 'Search by number or client',
          variant: 'text',
          icon: SearchIcon,
        },
        enableColumnFilter: true,
      },
      {
        id: 'client',
        accessorFn: (invoice) => invoice.clientName,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Client" />
        ),
        cell: ({ row }) => (
          <Link
            to="/admin/clients/$clientId"
            params={{ clientId: row.original.clientId }}
            className="underline-offset-4 hover:underline"
          >
            {row.original.clientName}
          </Link>
        ),
        meta: { label: 'Client' },
      },
      {
        id: 'status',
        accessorFn: (invoice) => invoice.status,
        enableSorting: false,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Status" />
        ),
        cell: ({ row }) => <InvoiceStatusBadge status={row.original.status} />,
        meta: {
          label: 'Status',
          variant: 'multiSelect',
          icon: CircleDotIcon,
          options: INVOICE_STATUS_OPTIONS,
        },
        enableColumnFilter: true,
      },
      {
        id: 'total',
        accessorFn: (invoice) => invoice.total,
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            label="Total"
            className="justify-end"
          />
        ),
        cell: ({ row }) => (
          <div className="tabular-nums">
            {formatMinor(row.original.total, row.original.currency)}
            <ConvertedAmount
              minor={row.original.total}
              currency={row.original.currency}
              record={row.original}
            />
          </div>
        ),
        meta: { label: 'Total' },
      },
      {
        id: 'dueDate',
        accessorFn: (invoice) => invoice.dueDate,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Due date" />
        ),
        cell: ({ row }) => {
          const relative = dueRelative(row.original, today)
          return (
            <div>
              {formatDay(row.original.dueDate)}
              {relative && (
                <span className="ms-1.5 text-xs text-muted-foreground">
                  ({relative})
                </span>
              )}
            </div>
          )
        },
        meta: { label: 'Due date' },
      },
      lastViewedColumn<InvoiceListRow>(),
    ],
    [today],
  )

  const { table } = useDataTable({
    data: invoices,
    columns,
    mode: 'client',
    getRowId: (invoice) => invoice.id,
    initialState: {
      pagination: { pageSize: 20, pageIndex: 0 },
      columnVisibility: HIDE_LAST_VIEWED,
    },
  })

  return (
    <>
      <PageHeader
        title="Invoices"
        description="Draft, send and track what you bill."
      >
        <Button nativeButton={false} render={<Link to="/admin/invoices/new" />}>
          <PlusIcon />
          New invoice
        </Button>
      </PageHeader>
      <DataTable
        table={table}
        empty={
          <>
            <p>No invoices yet.</p>
            <Button
              nativeButton={false}
              render={<Link to="/admin/invoices/new" />}
            >
              <PlusIcon data-icon="inline-start" />
              New invoice
            </Button>
          </>
        }
      >
        <DataTableToolbar table={table} />
      </DataTable>
    </>
  )
}
