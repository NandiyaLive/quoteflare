import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatDate } from '#/lib/format'
import type { McpWriteRow } from '#/server/mcp-writes'

// UTC, so the server and the browser render the same text.
const moment = (value: string) =>
  formatDate(value, {
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  })

export function McpWrites({ writes }: { writes: McpWriteRow[] }) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">Recent changes by agents</h2>
        <p className="text-sm text-muted-foreground">
          The last 20 changes that agents made. Times are UTC.
        </p>
      </div>
      {writes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No changes yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Caller</TableHead>
              <TableHead>Tool</TableHead>
              <TableHead>Record ID</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {writes.map((write) => (
              <TableRow key={write.id}>
                <TableCell className="whitespace-nowrap">
                  {moment(write.createdAt)}
                </TableCell>
                <TableCell>{write.callerName ?? write.callerKind}</TableCell>
                <TableCell>
                  <code className="font-mono text-xs">{write.tool}</code>
                </TableCell>
                <TableCell className="max-w-xs break-all whitespace-normal">
                  <code className="font-mono text-xs">
                    {write.targetId.replaceAll(',', ', ')}
                  </code>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  )
}
