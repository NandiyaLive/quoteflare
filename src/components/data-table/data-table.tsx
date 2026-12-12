'use client'

import {
  type Cell,
  type ColumnPinningPosition,
  FlexRender,
  type Header,
  type ReactTable,
  type Row,
  type RowData,
  Subscribe,
} from '@tanstack/react-table'
import { cn } from '@/lib/utils'
import * as React from 'react'

import type { DataTableFeatures } from '@/lib/data-table-features'

import {
  getAriaSort,
  getColumnPinningStyle,
  getColumnSizingStyle,
  getVisibleSelectedRows,
} from '@/lib/data-table-utils'
import { DataTablePagination } from '@/components/data-table/data-table-pagination'
import { useDirection } from '@/components/ui/direction'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

interface DataTableProps<
  TData extends RowData,
> extends React.ComponentProps<'div'> {
  table: ReactTable<DataTableFeatures, TData, unknown>
  actionBar?: React.ReactNode
  /** What an empty table says, with its create button where there is one. */
  empty?: React.ReactNode
}

export function DataTable<TData extends RowData>({
  table,
  actionBar,
  empty,
  children,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  ...props
}: DataTableProps<TData>) {
  const dir = useDirection()

  return (
    <div
      data-slot="data-table"
      dir={dir}
      className={cn('flex w-full flex-col gap-2.5 overflow-auto', className)}
      {...props}
    >
      {children}
      <div className="isolate overflow-hidden rounded-md border">
        <DataTableLayout
          table={table}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
        >
          <DataTableHeader table={table} />
          <DataTableBody table={table} />
        </DataTableLayout>
        <DataTableEmpty table={table} empty={empty} />
      </div>
      <div className="flex flex-col gap-2.5">
        <DataTablePagination table={table} />
        {actionBar ? (
          <DataTableActionBar table={table} actionBar={actionBar} />
        ) : null}
      </div>
    </div>
  )
}

interface DataTableLayoutProps<TData extends RowData> extends Pick<
  React.ComponentProps<'table'>,
  'aria-label' | 'aria-labelledby'
> {
  table: ReactTable<DataTableFeatures, TData, unknown>
  children: React.ReactNode
}

function DataTableLayout<TData extends RowData>({
  table,
  children,
  ...props
}: DataTableLayoutProps<TData>) {
  return (
    <table.Subscribe
      selector={(state) => ({
        columnOrder: state.columnOrder,
        columnPinning: state.columnPinning,
        columnSizing: state.columnSizing,
        columnVisibility: state.columnVisibility,
      })}
    >
      {() => (
        <Table
          className="table-fixed"
          style={getColumnSizingStyle(table)}
          {...props}
        >
          {children}
        </Table>
      )}
    </table.Subscribe>
  )
}

interface DataTableHeaderProps<TData extends RowData> {
  table: ReactTable<DataTableFeatures, TData, unknown>
}

function DataTableHeader<TData extends RowData>({
  table,
}: DataTableHeaderProps<TData>) {
  return (
    <table.Subscribe
      selector={(state) => ({
        columnOrder: state.columnOrder,
        columnPinning: state.columnPinning,
        columnVisibility: state.columnVisibility,
      })}
    >
      {() => (
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} className="group/row">
              {headerGroup.headers.map((header) => (
                <DataTableHeadCell
                  key={header.id}
                  header={header}
                  pinned={header.column.getIsPinned()}
                />
              ))}
            </TableRow>
          ))}
        </TableHeader>
      )}
    </table.Subscribe>
  )
}

interface DataTableHeadCellProps<TData extends RowData> {
  header: Header<DataTableFeatures, TData>
  pinned: ColumnPinningPosition
}

function DataTableHeadCell<TData extends RowData>({
  header,
  pinned,
}: DataTableHeadCellProps<TData>) {
  return (
    <Subscribe
      source={header.column.table.atoms.sorting}
      selector={(sorting) => getAriaSort(sorting, header.column.id)}
    >
      {(ariaSort) => (
        <TableHead
          aria-sort={ariaSort}
          colSpan={header.colSpan}
          className={getCellClassName(pinned)}
          style={getColumnPinningStyle(header.column)}
        >
          {header.isPlaceholder ? null : <FlexRender header={header} />}
        </TableHead>
      )}
    </Subscribe>
  )
}

interface DataTableBodyProps<TData extends RowData> {
  table: ReactTable<DataTableFeatures, TData, unknown>
}

function DataTableBody<TData extends RowData>({
  table,
}: DataTableBodyProps<TData>) {
  const rows = table.getRowModel().rows

  return (
    <TableBody>
      {rows.map((row) => (
        <DataTableRow key={row.id} row={row} />
      ))}
    </TableBody>
  )
}

/**
 * Below the table rather than in a cell, so a table wider than a phone does not
 * push the message off the screen.
 */
function DataTableEmpty<TData extends RowData>({
  table,
  empty,
}: DataTableBodyProps<TData> & { empty?: React.ReactNode }) {
  if (table.getRowModel().rows.length) return null

  // "Nothing here" rather than "no match": there are no rows at all, or the
  // filters are the ones the page opens with.
  const untouched =
    table.options.data.length === 0 ||
    JSON.stringify(table.store.state.columnFilters) ===
      JSON.stringify(table.initialState.columnFilters)

  return (
    <div
      data-slot="data-table-empty"
      className="flex min-h-24 flex-col items-center justify-center gap-3 border-t p-4 text-center text-sm whitespace-normal"
    >
      {untouched && empty ? empty : 'No results.'}
    </div>
  )
}

interface DataTableRowProps<TData extends RowData> {
  row: Row<DataTableFeatures, TData>
}

const DataTableRow = React.memo(DataTableRowImpl) as typeof DataTableRowImpl

function DataTableRowImpl<TData extends RowData>({
  row,
}: DataTableRowProps<TData>) {
  return (
    <Subscribe
      source={row.table.store}
      selector={(state) => ({
        columnOrder: state.columnOrder,
        columnPinning: state.columnPinning,
        columnVisibility: state.columnVisibility,
        isSelected: state.rowSelection[row.id] === true,
      })}
    >
      {({ isSelected }) => (
        <TableRow
          data-state={isSelected ? 'selected' : undefined}
          className="group/row"
        >
          {row.getVisibleCells().map((cell) => (
            <DataTableCell
              key={cell.id}
              cell={cell}
              pinned={cell.column.getIsPinned()}
            />
          ))}
        </TableRow>
      )}
    </Subscribe>
  )
}

interface DataTableCellProps<TData extends RowData> {
  cell: Cell<DataTableFeatures, TData>
  pinned: ColumnPinningPosition
}

const DataTableCell = React.memo(DataTableCellImpl) as typeof DataTableCellImpl

function DataTableCellImpl<TData extends RowData>({
  cell,
  pinned,
}: DataTableCellProps<TData>) {
  return (
    <TableCell
      className={getCellClassName(pinned)}
      style={getColumnPinningStyle(cell.column)}
    >
      <FlexRender cell={cell} />
    </TableCell>
  )
}

interface DataTableActionBarProps<TData extends RowData> {
  table: ReactTable<DataTableFeatures, TData, unknown>
  actionBar: React.ReactNode
}

function DataTableActionBar<TData extends RowData>({
  table,
  actionBar,
}: DataTableActionBarProps<TData>) {
  return (
    <table.Subscribe selector={() => getVisibleSelectedRows(table).length > 0}>
      {(hasVisibleSelectedRows) => (hasVisibleSelectedRows ? actionBar : null)}
    </table.Subscribe>
  )
}

function getCellClassName(pinned: ColumnPinningPosition) {
  return cn(
    'overflow-hidden',
    pinned === 'start' && 'shadow-[inset_-1px_0_0_var(--border)]',
    pinned === 'end' && 'shadow-[inset_1px_0_0_var(--border)]',
    pinned &&
      'bg-background transition-colors group-hover/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))] group-has-aria-expanded/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))] group-data-[state=selected]/row:bg-muted',
  )
}
