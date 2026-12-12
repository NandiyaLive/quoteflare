import { Fragment, type ReactElement, type ReactNode } from 'react'
import { MoreHorizontalIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export type MoreMenuItem = {
  label: string
  icon?: ReactNode
  disabled?: boolean
  /** Listed after a separator. Give it last. */
  destructive?: boolean
} & ({ onSelect: () => void } | { link: ReactElement })

/** The secondary actions of a detail page. */
export function MoreMenu({ items }: { items: (MoreMenuItem | false)[] }) {
  const shown = items.filter((item) => item !== false)
  if (shown.length === 0) return null
  const firstDestructive = shown.findIndex((item) => item.destructive)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="outline" />}>
        <MoreHorizontalIcon data-icon="inline-start" />
        More
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        {shown.map((item, index) => (
          <Fragment key={item.label}>
            {index === firstDestructive && index > 0 && (
              <DropdownMenuSeparator />
            )}
            <DropdownMenuItem
              variant={item.destructive ? 'destructive' : 'default'}
              disabled={item.disabled}
              {...('link' in item
                ? { render: item.link }
                : { onClick: item.onSelect })}
            >
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
