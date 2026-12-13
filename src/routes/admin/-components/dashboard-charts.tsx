import {
  Bar,
  BarChart,
  CartesianGrid,
  Label,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { formatDay } from '@/lib/format'
import { formatMinor } from '#/lib/decimal'
import { invoiceStatuses, type InvoiceStatus } from '#/db/schema'
import { INVOICE_STATUS_LABELS } from '#/lib/invoices'
import type { Overview } from '#/server/overview'

const monthLabel = (month: string) => formatDay(`${month}-01`).split(' ')[1]

const compact = (minor: number) =>
  new Intl.NumberFormat('en', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(minor / 100)

export function MonthlyChart({ overview }: { overview: Overview }) {
  const config = {
    paid: { label: 'Paid', color: 'var(--chart-3)' },
    unpaid: { label: 'Unpaid', color: 'var(--chart-2)' },
  } satisfies ChartConfig
  const data = overview.months.map((m) => ({
    month: m.month,
    paid: m.paid,
    unpaid: m.invoiced - m.paid,
  }))
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>Invoiced by month</CardTitle>
        <CardDescription>
          Sent and paid invoices by issue date, split into paid and unpaid.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={config} className="h-52 w-full">
          <BarChart data={data}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="month"
              tickLine={false}
              axisLine={false}
              tickFormatter={monthLabel}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={44}
              tickFormatter={compact}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(_, items) =>
                    monthLabel(String(items[0]?.payload.month))
                  }
                  formatter={(value, name) => (
                    <div className="flex flex-1 justify-between gap-4">
                      <span className="text-muted-foreground">
                        {config[name as keyof typeof config]?.label}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatMinor(Number(value), overview.currency)}
                      </span>
                    </div>
                  )}
                />
              }
            />
            <ChartLegend content={<ChartLegendContent />} />
            <Bar dataKey="paid" stackId="a" fill="var(--color-paid)" />
            <Bar
              dataKey="unpaid"
              stackId="a"
              fill="var(--color-unpaid)"
              radius={[4, 4, 0, 0]}
            />
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
  )
}

const STATUS_COLORS: Record<InvoiceStatus, string> = {
  paid: 'var(--chart-3)',
  sent: 'var(--chart-2)',
  overdue: 'var(--destructive)',
  draft: 'var(--chart-1)',
  void: 'var(--muted-foreground)',
}

export function StatusChart({ overview }: { overview: Overview }) {
  const config = Object.fromEntries(
    invoiceStatuses.map((status) => [
      status,
      { label: INVOICE_STATUS_LABELS[status], color: STATUS_COLORS[status] },
    ]),
  ) satisfies ChartConfig
  const data = overview.statuses.map((s) => ({
    ...s,
    fill: `var(--color-${s.status})`,
  }))
  const total = data.reduce((acc, s) => acc + s.count, 0)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Invoices by status</CardTitle>
        <CardDescription>Number of invoices in each status.</CardDescription>
      </CardHeader>
      <CardContent>
        {total === 0 ? (
          <p className="py-6 text-center text-muted-foreground">
            No invoices yet.
          </p>
        ) : (
          <>
            <ChartContainer
              config={config}
              className="mx-auto aspect-square h-48"
            >
              <PieChart>
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      hideLabel
                      formatter={(value, name, item) => (
                        <div className="flex flex-1 justify-between gap-4">
                          <span className="text-muted-foreground">
                            {config[name as keyof typeof config]?.label}
                          </span>
                          <span className="font-mono tabular-nums">
                            {value} ·{' '}
                            {formatMinor(
                              item.payload.amount,
                              overview.currency,
                            )}
                          </span>
                        </div>
                      )}
                    />
                  }
                />
                <Pie
                  data={data}
                  dataKey="count"
                  nameKey="status"
                  innerRadius="58%"
                  outerRadius="100%"
                  strokeWidth={2}
                >
                  <Label
                    content={({ viewBox }) =>
                      viewBox && 'cx' in viewBox ? (
                        <text
                          x={viewBox.cx}
                          y={viewBox.cy}
                          textAnchor="middle"
                          dominantBaseline="middle"
                        >
                          <tspan
                            x={viewBox.cx}
                            y={(viewBox.cy ?? 0) - 6}
                            className="fill-foreground text-2xl font-semibold"
                          >
                            {total}
                          </tspan>
                          <tspan
                            x={viewBox.cx}
                            y={(viewBox.cy ?? 0) + 14}
                            className="fill-muted-foreground text-xs"
                          >
                            invoices
                          </tspan>
                        </text>
                      ) : null
                    }
                  />
                </Pie>
              </PieChart>
            </ChartContainer>
            <ul className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
              {data.map((d) => (
                <li key={d.status} className="flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-xs"
                    style={{ background: STATUS_COLORS[d.status] }}
                  />
                  {INVOICE_STATUS_LABELS[d.status]}
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  )
}
