import { useMemo, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import {
  BanIcon,
  CircleDotIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/common/confirm-dialog'
import { DataTable } from '@/components/data-table/data-table'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DataTableToolbar } from '@/components/data-table/data-table-toolbar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { useDataTable } from '@/hooks/use-data-table'
import type { DataTableFeatures } from '@/lib/data-table-features'
import { callAction } from '#/lib/action-errors'
import { API_AREAS } from '#/lib/api-keys'
import { formatDate } from '#/lib/format'
import type { ApiKeyRow } from '#/server/api-keys'
import { revokeApiKeyAction } from '#/server/api-keys-actions'
import { areaDetails, levelLabels } from './api-key-areas'
import { ApiKeyDialog } from './api-key-dialog'

const day = (value: string) => formatDate(value, { month: 'short' })

export function ApiKeys({ apiKeys }: { apiKeys: ApiKeyRow[] }) {
  const router = useRouter()
  const [dialog, setDialog] = useState<{
    open: boolean
    apiKey: ApiKeyRow | null
  }>({ open: false, apiKey: null })
  const { confirm, dialog: confirmDialog } = useConfirm()

  const revoke = async (apiKey: ApiKeyRow) => {
    const confirmed = await confirm({
      title: `Revoke ${apiKey.name}?`,
      description:
        'Anything using this key stops working at once. A revoked key cannot be restored.',
      confirmLabel: 'Revoke key',
    })
    if (!confirmed) return
    const result = await callAction(
      () => revokeApiKeyAction({ data: { id: apiKey.id } }),
      'Could not revoke the key. Try again.',
    )
    if (!result) return
    if (result.ok) toast.success('Key revoked.')
    else toast.error('This key was already revoked or no longer exists.')
    await router.invalidate()
  }

  const columns = useMemo<ColumnDef<DataTableFeatures, ApiKeyRow>[]>(
    () => [
      {
        id: 'name',
        accessorKey: 'name',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Name" />
        ),
        cell: ({ row }) => (
          <span className="font-medium">{row.original.name}</span>
        ),
        meta: {
          label: 'Name',
          placeholder: 'Search by name',
          variant: 'text',
          icon: SearchIcon,
        },
        enableColumnFilter: true,
      },
      {
        id: 'prefix',
        accessorKey: 'prefix',
        enableSorting: false,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Key" />
        ),
        cell: ({ row }) => (
          <code className="font-mono text-xs">{row.original.prefix}...</code>
        ),
        meta: { label: 'Key' },
      },
      {
        id: 'permissions',
        enableSorting: false,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Permissions" />
        ),
        cell: ({ row }) => {
          const granted = API_AREAS.filter(
            (area) => row.original.permissions[area] !== 'none',
          )
          if (granted.length === 0) {
            return <span className="text-muted-foreground">No access</span>
          }
          return (
            <div className="flex max-w-md flex-wrap gap-1">
              {granted.map((area) => {
                const level = row.original.permissions[area]
                return (
                  <Badge
                    key={area}
                    variant={level === 'write' ? 'default' : 'secondary'}
                  >
                    {areaDetails[area].label}: {levelLabels[level]}
                  </Badge>
                )
              })}
            </div>
          )
        },
        meta: { label: 'Permissions' },
      },
      {
        id: 'status',
        accessorFn: (key) => (key.revokedAt ? 'Revoked' : 'Active'),
        enableSorting: false,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Status" />
        ),
        cell: ({ row }) => (
          <Badge variant={row.original.revokedAt ? 'outline' : 'secondary'}>
            {row.original.revokedAt ? 'Revoked' : 'Active'}
          </Badge>
        ),
        meta: {
          label: 'Status',
          variant: 'multiSelect',
          icon: CircleDotIcon,
          options: [
            { label: 'Active', value: 'Active' },
            { label: 'Revoked', value: 'Revoked' },
          ],
        },
        enableColumnFilter: true,
      },
      {
        id: 'lastUsed',
        accessorFn: (key) => key.lastUsedAt ?? '',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Last used" />
        ),
        cell: ({ row }) =>
          row.original.lastUsedAt ? day(row.original.lastUsedAt) : 'Never',
        meta: { label: 'Last used' },
      },
      {
        id: 'created',
        accessorKey: 'createdAt',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Created" />
        ),
        cell: ({ row }) => day(row.original.createdAt),
        meta: { label: 'Created' },
      },
      {
        id: 'actions',
        size: 100,
        enableSorting: false,
        enableHiding: false,
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const apiKey = row.original
          if (apiKey.revokedAt) return null
          return (
            <div className="flex justify-end">
              <ButtonGroup>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={`Edit ${apiKey.name}`}
                  onClick={() => setDialog({ open: true, apiKey })}
                >
                  <PencilIcon />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={`Revoke ${apiKey.name}`}
                  onClick={() => void revoke(apiKey)}
                >
                  <BanIcon />
                </Button>
              </ButtonGroup>
            </div>
          )
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const { table } = useDataTable({
    data: apiKeys,
    columns,
    mode: 'client',
    getRowId: (key) => key.id,
    initialState: {
      pagination: { pageSize: 20, pageIndex: 0 },
      columnFilters: [{ id: 'status', value: ['Active'] }],
    },
  })

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-semibold">API keys</h2>
          <p className="text-sm text-muted-foreground">
            Keys let agents such as Claude Code use Quoteflare for you.
          </p>
        </div>
        <Button onClick={() => setDialog({ open: true, apiKey: null })}>
          <PlusIcon />
          New key
        </Button>
      </div>
      <DataTable table={table}>
        <DataTableToolbar table={table} />
      </DataTable>
      <ApiKeyDialog
        open={dialog.open}
        apiKey={dialog.apiKey}
        onClose={() => setDialog({ open: false, apiKey: null })}
      />
      {confirmDialog}
    </section>
  )
}
