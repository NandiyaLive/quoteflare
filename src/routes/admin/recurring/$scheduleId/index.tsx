import { createFileRoute, notFound } from '@tanstack/react-router'
import {
  getRecurringFormContext,
  getScheduleDetail,
} from '#/server/recurring-actions'
import { RecurringEditor } from '../-components/recurring-editor'
import { adminHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/recurring/$scheduleId/')({
  staticData: { breadcrumb: 'Schedule' },
  loader: async ({ params }) => {
    const [schedule, context] = await Promise.all([
      getScheduleDetail({ data: params.scheduleId }),
      getRecurringFormContext(),
    ])
    if (!schedule) throw notFound()
    return { schedule, context }
  },
  head: ({ loaderData }) => {
    const client = loaderData?.context.clients.find(
      (c) => c.id === loaderData.schedule.values.clientId,
    )
    return adminHead(client ? `Schedule for ${client.name}` : 'Schedule')
  },
  notFoundComponent: () => (
    <p className="text-muted-foreground">This schedule does not exist.</p>
  ),
  component: function SchedulePage() {
    const { schedule, context } = Route.useLoaderData()
    return (
      <RecurringEditor
        context={context}
        schedule={schedule.values}
        progress={{ active: schedule.active, runCount: schedule.runCount }}
      />
    )
  },
})
