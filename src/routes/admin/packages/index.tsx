import { createFileRoute, useRouter } from '@tanstack/react-router'
import { getPackages } from '#/server/packages-actions'
import { useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { useConfirm } from '@/components/common/confirm-dialog'
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  PencilIcon,
  PlusIcon,
  XIcon,
} from 'lucide-react'
import { CategoriesDialog } from '@/components/common/categories-dialog'
import PageHeader from '@/components/common/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { Card, CardContent } from '@/components/ui/card'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { DataTableFacetedFilter } from '@/components/data-table/data-table-faceted-filter'
import { Input } from '@/components/ui/input'
import { useDataTable } from '@/hooks/use-data-table'
import type { DataTableFeatures } from '@/lib/data-table-features'
import type { PackageRow } from '#/server/packages'
import {
  reorderPackagesAction,
  savePackageCategoriesAction,
  setPackageActiveAction,
} from '#/server/packages-actions'
import { PackageDialog } from './-components/package-dialog'
import { toast } from 'sonner'
import { callAction } from '#/lib/action-errors'
import { adminHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/packages/')({
  head: () => adminHead('Packages'),
  loader: () => getPackages(),
  component: PackagesPage,
})

type ListedPackage = PackageRow & { estimate: string | null }

function PackagesPage() {
  const { packages, categories, services } = Route.useLoaderData()
  const router = useRouter()
  const [editing, setEditing] = useState<PackageRow | 'new' | null>(null)
  const [editingCategories, setEditingCategories] = useState(false)
  const [busy, setBusy] = useState(false)

  const { confirm, dialog } = useConfirm()

  const run = async (
    action: () => Promise<{ ok: boolean; error?: string }>,
  ) => {
    setBusy(true)
    try {
      const result = await callAction(
        action,
        'Could not update the packages. Try again.',
      )
      if (result && !result.ok) {
        toast.error(result.error ?? 'Something went wrong.')
      }
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  // The cards are not a table. The columns only describe what can be filtered.
  const columns = useMemo<ColumnDef<DataTableFeatures, ListedPackage>[]>(
    () => [
      {
        id: 'search',
        accessorFn: (pkg) =>
          [
            pkg.name,
            pkg.description,
            ...pkg.items.map((i) => i.serviceName),
          ].join('\n'),
        meta: { variant: 'text' },
        enableColumnFilter: true,
      },
      {
        id: 'category',
        accessorFn: (pkg) => pkg.categoryName ?? '',
        meta: {
          variant: 'multiSelect',
          options: categories.map((c) => ({ label: c.name, value: c.name })),
        },
        enableColumnFilter: true,
      },
    ],
    [categories],
  )

  const { table } = useDataTable({
    data: packages,
    columns,
    mode: 'client',
    getRowId: (pkg) => pkg.id,
  })

  const search = table.getColumn('search')
  const searchValue = search?.getFilterValue()
  const filtered = table.state.columnFilters.length > 0
  const visible = table.getFilteredRowModel().rows.map((row) => row.original)

  const move = (index: number, offset: -1 | 1) => {
    const ids = packages.map((p) => p.id)
    const [moved] = ids.splice(index, 1)
    ids.splice(index + offset, 0, moved)
    return run(() => reorderPackagesAction({ data: { ids } }))
  }

  const toggle = async (pkg: PackageRow) => {
    if (
      pkg.active &&
      !(await confirm({
        title: `Archive ${pkg.name}?`,
        description:
          'Archived packages no longer appear in the calculator. Existing quotes and invoices keep them.',
        confirmLabel: 'Archive package',
      }))
    )
      return
    await run(() =>
      setPackageActiveAction({ data: { id: pkg.id, active: !pkg.active } }),
    )
  }

  return (
    <>
      <PageHeader
        title="Packages"
        description="Ready-made starting points shown first in the price calculator."
      >
        <Button variant="outline" onClick={() => setEditingCategories(true)}>
          Categories
        </Button>
        <Button onClick={() => setEditing('new')}>
          <PlusIcon data-icon="inline-start" />
          New package
        </Button>
      </PageHeader>

      {packages.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Search packages"
            placeholder="Search packages..."
            className="w-40 lg:w-56"
            value={typeof searchValue === 'string' ? searchValue : ''}
            onChange={(event) =>
              search?.setFilterValue(event.target.value || undefined)
            }
          />
          <DataTableFacetedFilter
            column={table.getColumn('category')}
            title="Category"
            options={categories.map((c) => ({ label: c.name, value: c.name }))}
            multiple
          />
          {filtered && (
            <Button
              variant="outline"
              className="border-dashed"
              onClick={() => table.resetColumnFilters(true)}
            >
              <XIcon data-icon="inline-start" />
              Reset
            </Button>
          )}
        </div>
      )}

      {packages.length === 0 ? (
        <p className="text-muted-foreground">
          No packages yet. The calculator offers only Start from scratch.
        </p>
      ) : visible.length === 0 ? (
        <p className="text-muted-foreground">No packages match.</p>
      ) : (
        <Accordion multiple className="gap-4">
          {visible.map((pkg) => {
            const index = packages.indexOf(pkg)
            return (
              <AccordionItem
                key={pkg.id}
                value={pkg.id}
                className="gap-0 not-last:border-b-0"
                render={<Card data-testid="package-row" />}
              >
                <CardContent className="flex flex-wrap items-center justify-between gap-x-16 gap-y-3">
                  <div className="min-w-0 flex-1">
                    <AccordionTrigger className="items-center py-0 hover:no-underline">
                      <span className="flex flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{pkg.name}</span>
                          {pkg.categoryName && (
                            <Badge variant="outline">{pkg.categoryName}</Badge>
                          )}
                          {pkg.isPrivate && (
                            <Badge variant="outline">Private</Badge>
                          )}
                          {!pkg.active && (
                            <Badge variant="secondary">Archived</Badge>
                          )}
                        </span>
                        <span className="font-normal text-muted-foreground">
                          {pkg.items.length}{' '}
                          {pkg.items.length === 1 ? 'item' : 'items'}
                          {pkg.estimate && ` · Estimated ${pkg.estimate}`}
                        </span>
                      </span>
                    </AccordionTrigger>
                  </div>
                  <ButtonGroup>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Move ${pkg.name} up`}
                      disabled={busy || filtered || index === 0}
                      onClick={() => void move(index, -1)}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Move ${pkg.name} down`}
                      disabled={
                        busy || filtered || index === packages.length - 1
                      }
                      onClick={() => void move(index, 1)}
                    >
                      <ArrowDownIcon />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Edit ${pkg.name}`}
                      onClick={() => setEditing(pkg)}
                    >
                      <PencilIcon />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`${pkg.active ? 'Archive' : 'Restore'} ${pkg.name}`}
                      disabled={busy}
                      onClick={() => void toggle(pkg)}
                    >
                      {pkg.active ? <ArchiveIcon /> : <ArchiveRestoreIcon />}
                    </Button>
                  </ButtonGroup>
                </CardContent>
                <AccordionContent className="pb-0 [&_p:not(:last-child)]:mb-0">
                  <CardContent className="flex flex-col gap-1.5 pt-3 pl-10">
                    {pkg.description && (
                      <p className="text-muted-foreground">{pkg.description}</p>
                    )}
                    <ul className="list-disc pl-4 marker:text-muted-foreground">
                      {pkg.items.map((i) => (
                        <li key={i.serviceId}>
                          {i.quantity > 1
                            ? `${i.serviceName} x${i.quantity}`
                            : i.serviceName}
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </AccordionContent>
              </AccordionItem>
            )
          })}
        </Accordion>
      )}

      <CategoriesDialog
        open={editingCategories}
        categories={categories}
        noun="packages"
        save={(values) => savePackageCategoriesAction({ data: values })}
        onClose={() => setEditingCategories(false)}
      />
      <PackageDialog
        editing={editing}
        categories={categories}
        services={services}
        onClose={() => setEditing(null)}
      />
      {dialog}
    </>
  )
}
