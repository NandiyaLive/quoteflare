import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import type { PlatformStats } from '#/lib/lead-stats'

const config = {
  saved: { label: 'Saved', color: 'var(--chart-1)' },
  messaged: { label: 'Messaged', color: 'var(--chart-2)' },
  replied: { label: 'Replied', color: 'var(--chart-3)' },
  won: { label: 'Won', color: 'var(--chart-4)' },
  closedNoReply: { label: 'Closed, no reply', color: 'var(--chart-5)' },
} satisfies ChartConfig

export default function LeadStatsChart({
  data,
}: {
  data: Array<PlatformStats & { label: string }>
}) {
  return (
    <ChartContainer config={config} className="h-56 w-full">
      <BarChart data={data}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={32}
          allowDecimals={false}
        />
        <ChartTooltip
          content={<ChartTooltipContent />}
          itemSorter={(item) =>
            Object.keys(config).indexOf(String(item.dataKey))
          }
        />
        {/* Keeps the funnel order. Recharts sorts by name otherwise. */}
        <ChartLegend content={<ChartLegendContent />} itemSorter={null} />
        {Object.keys(config).map((key) => (
          <Bar
            key={key}
            dataKey={key}
            fill={`var(--color-${key})`}
            radius={[4, 4, 0, 0]}
          />
        ))}
      </BarChart>
    </ChartContainer>
  )
}
