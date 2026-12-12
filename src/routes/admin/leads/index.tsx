import { createFileRoute, Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { parseAsStringLiteral, useQueryState } from 'nuqs'
import { CircleDotIcon, GlobeIcon, PlusIcon, SearchIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import PageHeader from '@/components/common/page-header'
import { DataTable } from '@/components/data-table/data-table'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DataTableToolbar } from '@/components/data-table/data-table-toolbar'
import { useDataTable } from '@/hooks/use-data-table'
import type { DataTableFeatures } from '@/lib/data-table-features'
import { leadPlatforms, leadStatuses } from '#/db/schema'
import { groupTodayLeads, isOverdue } from '#/lib/lead-inputs'
import {
  LEAD_PLATFORM_LABELS,
  LEAD_STATUS_LABELS,
  OPEN_LEAD_STATUSES,
} from '#/lib/leads'
import type { LeadRow } from '#/server/leads'
import { getLeads } from '#/server/leads-actions'
import { formatDay } from '@/lib/format'
import { PlatformBadge, StatusBadge } from './-components/lead-badges'
import { CloseLeadDialog } from './-components/close-lead-dialog'
import { AddLeadDialog } from './-components/add-lead-dialog'
import { StatsPanel } from './-components/stats-panel'
import { TodaySection } from './-components/today-section'
import { useLeadActions } from './-components/use-lead-actions'
import { adminHead } from '#/lib/page-title'

const TABS = [
  { value: 'today', label: 'Today' },
  { value: 'all', label: 'All leads' },
  { value: 'stats', label: 'Stats' },
] as const

// Kept in the URL so that going back from a lead returns to the same tab.
const tabParser = parseAsStringLiteral(
  TABS.map((tab) => tab.value),
).withDefault('today')

export const Route = createFileRoute('/admin/leads/')({
  head: () => adminHead('Leads'),
  loader: () => getLeads(),
  component: LeadsPage,
})

function LeadsPage() {
  const { leads, today, maxFollowUps } = Route.useLoaderData()
  const { run, closeAsNoReply, pendingId, dialog } = useLeadActions()
  const [closing, setClosing] = useState<LeadRow | null>(null)
  const [adding, setAdding] = useState(false)
  const [tab, setTab] = useQueryState('tab', tabParser)
  const dueCount = groupTodayLeads(leads, today).reduce(
    (sum, group) => sum + group.leads.length,
    0,
  )

  const columns = useMemo<ColumnDef<DataTableFeatures, LeadRow>[]>(
    () => [
      {
        id: 'handle',
        accessorFn: (lead) => `${lead.handle} ${lead.name}`,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Lead" />
        ),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <Link
              to="/admin/leads/$leadId"
              params={{ leadId: row.original.id }}
              className="font-medium underline-offset-4 hover:underline"
            >
              {row.original.handle}
            </Link>
            {row.original.name && (
              <span className="text-sm text-muted-foreground">
                {row.original.name}
              </span>
            )}
          </div>
        ),
        meta: {
          label: 'Lead',
          placeholder: 'Search by handle or name',
          variant: 'text',
          icon: SearchIcon,
        },
        enableColumnFilter: true,
      },
      {
        id: 'platform',
        accessorFn: (lead) => LEAD_PLATFORM_LABELS[lead.platform],
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Platform" />
        ),
        cell: ({ row }) => <PlatformBadge platform={row.original.platform} />,
        meta: {
          label: 'Platform',
          variant: 'multiSelect',
          icon: GlobeIcon,
          options: leadPlatforms.map((value) => ({
            label: LEAD_PLATFORM_LABELS[value],
            value: LEAD_PLATFORM_LABELS[value],
          })),
        },
        enableColumnFilter: true,
      },
      {
        id: 'status',
        accessorFn: (lead) => LEAD_STATUS_LABELS[lead.status],
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Status" />
        ),
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
        meta: {
          label: 'Status',
          variant: 'multiSelect',
          icon: CircleDotIcon,
          options: leadStatuses.map((value) => ({
            label: LEAD_STATUS_LABELS[value],
            value: LEAD_STATUS_LABELS[value],
          })),
        },
        enableColumnFilter: true,
      },
      {
        id: 'nextActionOn',
        accessorFn: (lead) => lead.nextActionOn ?? '',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} label="Next action" />
        ),
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-2">
            {formatDay(row.original.nextActionOn)}
            {isOverdue(row.original, today) && (
              <Badge variant="destructive">Overdue</Badge>
            )}
          </div>
        ),
        meta: { label: 'Next action' },
      },
    ],
    [today],
  )

  const { table } = useDataTable({
    data: leads,
    columns,
    mode: 'client',
    getRowId: (lead) => lead.id,
    initialState: {
      pagination: { pageSize: 20, pageIndex: 0 },
      // Hides won and closed leads until the status filter includes them.
      columnFilters: [
        {
          id: 'status',
          value: OPEN_LEAD_STATUSES.map((status) => LEAD_STATUS_LABELS[status]),
        },
      ],
    },
  })

  return (
    <>
      <PageHeader
        title="Leads"
        description="Profiles you saved to message, and where each one stands."
      >
        <Button onClick={() => setAdding(true)}>
          <PlusIcon />
          Add lead
        </Button>
      </PageHeader>
      <Tabs
        value={tab}
        onValueChange={(value) => void setTab(value)}
        className="gap-6"
      >
        <TabsList
          variant="line"
          className="w-full justify-start gap-4 border-b p-0 group-data-[orientation=horizontal]/tabs:h-auto"
        >
          {TABS.map(({ value, label }) => (
            <TabsTrigger
              key={value}
              value={value}
              className="h-auto flex-none px-0 pt-1 pb-1 font-semibold group-data-[orientation=horizontal]/tabs:after:-bottom-0.5 group-data-[orientation=horizontal]/tabs:after:h-0.5 group-data-[orientation=horizontal]/tabs:after:bg-primary data-active:text-primary"
            >
              {label}
              {value === 'today' && dueCount > 0 && (
                <Badge
                  aria-label={`${dueCount} due`}
                  className="h-4 min-w-4 px-1 text-[0.625rem] tabular-nums"
                >
                  {dueCount}
                </Badge>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="today">
          <TodaySection
            leads={leads}
            today={today}
            maxFollowUps={maxFollowUps}
            pendingId={pendingId}
            onAction={(action) => void run(action)}
            onCloseAsNoReply={(lead) => void closeAsNoReply(lead)}
            onClose={setClosing}
          />
        </TabsContent>
        <TabsContent value="all">
          <DataTable
            table={table}
            empty={
              <>
                <p>No open leads.</p>
                <Button onClick={() => setAdding(true)}>
                  <PlusIcon data-icon="inline-start" />
                  Add lead
                </Button>
              </>
            }
          >
            <DataTableToolbar table={table} />
          </DataTable>
        </TabsContent>
        <TabsContent value="stats">
          <StatsPanel />
        </TabsContent>
      </Tabs>
      <AddLeadDialog open={adding} onClose={() => setAdding(false)} />
      <CloseLeadDialog
        lead={closing}
        onClose={() => setClosing(null)}
        onConfirm={(id, reason) => run({ type: 'close', id, reason })}
      />
      {dialog}
    </>
  )
}
