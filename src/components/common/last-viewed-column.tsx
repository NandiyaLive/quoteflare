import type { ColumnDef } from '@tanstack/react-table'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import type { DataTableFeatures } from '@/lib/data-table-features'
import { formatMoment } from '#/lib/format'

/** Hidden until turned on in the view options. Pass in `initialState`. */
export const HIDE_LAST_VIEWED = { lastViewed: false }

/** When the client last opened the link, for the invoice and quote lists. */
export function lastViewedColumn<
  Row extends { lastViewedAt: string | null },
>(): ColumnDef<DataTableFeatures, Row> {
  return {
    id: 'lastViewed',
    // Never-viewed rows sort below every viewed one.
    accessorFn: (row) => row.lastViewedAt ?? '',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} label="Last viewed (UTC)" />
    ),
    cell: ({ row }) =>
      row.original.lastViewedAt ? (
        formatMoment(row.original.lastViewedAt)
      ) : (
        <span className="text-muted-foreground">Not viewed</span>
      ),
    meta: { label: 'Last viewed' },
  }
}
