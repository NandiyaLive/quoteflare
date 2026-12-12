import {
  createFileRoute,
  Link,
  notFound,
  useRouter,
} from '@tanstack/react-router'
import { getClientDetail } from '#/server/clients-actions'
import { useState } from 'react'
import { useConfirm } from '@/components/common/confirm-dialog'
import BackButton from '@/components/common/back-button'
import PageHeader from '@/components/common/page-header'
import { MoreMenu } from '@/components/common/more-menu'
import { ArchiveIcon, ArchiveRestoreIcon, PencilIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatDay } from '@/lib/format'
import { toClientFormValues } from '#/lib/clients'
import { formatMinor } from '#/lib/decimal'
import { LEAD_PLATFORM_LABELS } from '#/lib/leads'
import { RECURRING_INTERVAL_LABELS, scheduleStatus } from '#/lib/recurring'
import { setClientArchivedAction } from '#/server/clients-actions'
import { ClientDialog } from '../-components/client-dialog'
import { callAction } from '#/lib/action-errors'
import { toast } from 'sonner'
import { adminHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/clients/$clientId/')({
  staticData: { breadcrumb: 'Client' },
  loader: async ({ params }) => {
    const detail = await getClientDetail({ data: params.clientId })
    if (!detail) throw notFound()
    return { ...detail, crumb: detail.client.name }
  },
  head: ({ loaderData }) => adminHead(loaderData?.crumb ?? 'Client'),
  notFoundComponent: () => (
    <p className="text-muted-foreground">This client does not exist.</p>
  ),
  component: ClientPage,
})

function ClientPage() {
  const { client, invoices, lead, totals, schedules } = Route.useLoaderData()
  const router = useRouter()
  const [editing, setEditing] = useState(false)

  const { confirm, dialog } = useConfirm()

  const toggleArchived = async () => {
    if (
      !client.archived &&
      !(await confirm({
        title: `Archive ${client.name}?`,
        description:
          'Archived clients are hidden from the active list and cannot be picked for new invoices.',
        confirmLabel: 'Archive client',
      }))
    )
      return
    const result = await callAction(
      () =>
        setClientArchivedAction({
          data: { id: client.id, archived: !client.archived },
        }),
      'Could not update the client. Try again.',
    )
    if (result && !result.ok) toast.error('Client not found. Reload the page.')
    await router.invalidate()
  }

  return (
    <>
      <PageHeader
        back={
          <BackButton link={<Link to="/admin/clients" />}>
            Back to clients
          </BackButton>
        }
        title={client.name}
        description={
          <span className="inline-flex items-center gap-2">
            <Badge variant={client.archived ? 'outline' : 'secondary'}>
              {client.archived ? 'Archived' : 'Active'}
            </Badge>
            {client.company}
          </span>
        }
      >
        {/* Archived clients cannot be picked for new invoices or quotes. */}
        {!client.archived && (
          <>
            <Button
              variant="outline"
              nativeButton={false}
              render={
                <Link to="/admin/quotes/new" search={{ clientId: client.id }} />
              }
            >
              New quote
            </Button>
            <Button
              nativeButton={false}
              render={
                <Link
                  to="/admin/invoices/new"
                  search={{ clientId: client.id }}
                />
              }
            >
              New invoice
            </Button>
          </>
        )}
        <MoreMenu
          items={[
            {
              label: 'Edit',
              icon: <PencilIcon />,
              onSelect: () => setEditing(true),
            },
            {
              label: client.archived ? 'Restore' : 'Archive',
              icon: client.archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />,
              onSelect: () => void toggleArchived(),
            },
          ]}
        />
      </PageHeader>
      <div className="grid items-start gap-6 lg:grid-cols-3">
        {totals.length > 0 && (
          <Card className="lg:col-span-3" data-testid="client-totals">
            <CardHeader>
              <CardTitle>Totals</CardTitle>
              <CardDescription>
                Billed counts invoices that are not draft or void. Paid counts
                paid invoices and paid advances. Days to pay run from the issue
                date to the recorded paid date.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Currency</TableHead>
                    <TableHead className="text-right">Billed</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                    <TableHead className="text-right">
                      Average days to pay
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {totals.map((sums) => (
                    <TableRow key={sums.currency}>
                      <TableCell className="font-medium">
                        {sums.currency}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMinor(sums.billed, sums.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMinor(sums.paid, sums.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMinor(sums.outstanding, sums.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {sums.averageDaysToPay === null ? (
                          <span className="text-muted-foreground">
                            No paid dates
                          </span>
                        ) : (
                          `${sums.averageDaysToPay} (${sums.timedPayments} ${sums.timedPayments === 1 ? 'invoice' : 'invoices'})`
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Invoices</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Number</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Issued</TableHead>
                    <TableHead>Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoices.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={4}
                        className="h-24 text-center text-muted-foreground"
                      >
                        No invoices for this client yet.
                      </TableCell>
                    </TableRow>
                  )}
                  {invoices.map((invoice) => (
                    <TableRow key={invoice.id}>
                      <TableCell className="font-medium">
                        <Link
                          to="/admin/invoices/$invoiceId"
                          params={{ invoiceId: invoice.id }}
                          className="underline-offset-4 hover:underline"
                        >
                          {invoice.number}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize">
                          {invoice.status}
                        </Badge>
                      </TableCell>
                      <TableCell>{formatDay(invoice.issueDate)}</TableCell>
                      <TableCell>{formatDay(invoice.dueDate)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <Card data-testid="client-schedules">
            <CardHeader>
              <CardTitle>Recurring schedules</CardTitle>
            </CardHeader>
            <CardContent>
              {schedules.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No recurring schedules for this client.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Interval</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Next run</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {schedules.map((schedule) => {
                      const status = scheduleStatus(schedule)
                      return (
                        <TableRow key={schedule.id}>
                          <TableCell className="font-medium">
                            <Link
                              to="/admin/recurring/$scheduleId"
                              params={{ scheduleId: schedule.id }}
                              className="underline-offset-4 hover:underline"
                            >
                              {RECURRING_INTERVAL_LABELS[schedule.interval]}
                            </Link>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">{status}</Badge>
                          </TableCell>
                          <TableCell>
                            {status === 'Ended'
                              ? 'None'
                              : formatDay(schedule.nextRunDate)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatMinor(schedule.total, schedule.currency)}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            <div>
              <p className="mb-1 font-medium">Email</p>
              {client.email ? (
                <a
                  href={`mailto:${client.email}`}
                  className="text-muted-foreground underline-offset-4 hover:underline"
                >
                  {client.email}
                </a>
              ) : (
                <p className="text-muted-foreground">No email.</p>
              )}
            </div>
            <div>
              <p className="mb-1 font-medium">Phone</p>
              {client.phone ? (
                <a
                  href={`tel:${client.phone.replace(/[^+\d]/g, '')}`}
                  className="text-muted-foreground underline-offset-4 hover:underline"
                >
                  {client.phone}
                </a>
              ) : (
                <p className="text-muted-foreground">No phone.</p>
              )}
            </div>
            <div>
              <p className="mb-1 font-medium">Address</p>
              <p className="whitespace-pre-wrap text-muted-foreground">
                {client.address || 'No address.'}
              </p>
            </div>
            {lead && (
              <div>
                <p className="mb-1 font-medium">Source lead</p>
                <Link
                  to="/admin/leads/$leadId"
                  params={{ leadId: lead.id }}
                  className="text-muted-foreground underline-offset-4 hover:underline"
                >
                  {LEAD_PLATFORM_LABELS[lead.platform]} {lead.handle}
                </Link>
              </div>
            )}
            <div>
              <p className="mb-1 font-medium">Notes</p>
              <p className="whitespace-pre-wrap text-muted-foreground">
                {client.notes || 'No notes.'}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
      <ClientDialog
        open={editing}
        client={toClientFormValues(client)}
        onClose={() => setEditing(false)}
      />
      {dialog}
    </>
  )
}
