import { useLayoutEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { API_AREAS } from '#/lib/api-keys'
import type { ApiKeyRow } from '#/server/api-keys'
import { areaDetails, levelLabels } from './api-key-areas'

const GAP = 4 // gap-1

/** One line of permission badges. Those that do not fit move into a "+N" tooltip. */
export function PermissionBadges({
  permissions,
}: {
  permissions: ApiKeyRow['permissions']
}) {
  const granted = API_AREAS.filter((area) => permissions[area] !== 'none').map(
    (area) => ({
      area,
      text: `${areaDetails[area].label}: ${levelLabels[permissions[area]]}`,
      variant:
        permissions[area] === 'write'
          ? ('default' as const)
          : ('secondary' as const),
    }),
  )
  const containerRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(granted.length)
  const labels = granted.map((item) => item.text).join()

  useLayoutEffect(() => {
    const container = containerRef.current
    const measure = measureRef.current
    if (!container || !measure) return
    const update = () => {
      // The hidden row holds every badge, then the widest "+N" badge.
      const widths = Array.from(
        measure.children,
        (child) => (child as HTMLElement).offsetWidth,
      )
      const more = widths.pop() ?? 0
      const available = container.clientWidth
      const all = widths.reduce((sum, width) => sum + width + GAP, -GAP)
      if (all <= available) return setFits(widths.length)
      let used = more
      let count = 0
      while (count < widths.length && used + widths[count] + GAP <= available) {
        used += widths[count] + GAP
        count++
      }
      setFits(Math.max(count, 1))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(container)
    observer.observe(measure) // badge widths change when the font loads
    return () => observer.disconnect()
  }, [labels])

  if (granted.length === 0) {
    return <span className="text-muted-foreground">No access</span>
  }
  const hidden = granted.slice(fits)

  return (
    <div ref={containerRef} className="relative flex gap-1 overflow-hidden">
      {granted.slice(0, fits).map((item) => (
        <Badge key={item.area} variant={item.variant}>
          {item.text}
        </Badge>
      ))}
      {hidden.length > 0 && (
        <Tooltip>
          <TooltipTrigger
            aria-label={`${hidden.length} more: ${hidden.map((item) => item.text).join(', ')}`}
            render={
              <Badge variant="outline" render={<button type="button" />} />
            }
          >
            +{hidden.length}
          </TooltipTrigger>
          <TooltipContent className="flex-col items-start gap-0.5">
            {hidden.map((item) => (
              <span key={item.area}>{item.text}</span>
            ))}
          </TooltipContent>
        </Tooltip>
      )}
      <div
        ref={measureRef}
        aria-hidden
        className="invisible absolute top-0 left-0 flex w-max gap-1"
      >
        {granted.map((item) => (
          <Badge key={item.area} variant={item.variant}>
            {item.text}
          </Badge>
        ))}
        <Badge variant="outline">+{granted.length}</Badge>
      </div>
    </div>
  )
}
