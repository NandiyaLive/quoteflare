import { Skeleton } from '@/components/ui/skeleton'
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
} from '@/components/ui/sidebar'

const ROW_WIDTHS = ['w-24', 'w-20', 'w-28', 'w-16', 'w-24', 'w-20', 'w-28']

/**
 * What the Worker sends for `/admin`, which renders in the browser. It shows
 * the sidebar and header outline until the layout's loader returns.
 */
export function AdminPending() {
  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <Skeleton className="m-2 size-8 rounded-md" />
        </SidebarHeader>
        <SidebarContent className="gap-3 p-2">
          {ROW_WIDTHS.map((width, index) => (
            <div key={index} className="flex h-8 items-center gap-2 px-2">
              <Skeleton className="size-4 rounded-md" />
              <Skeleton className={`h-4 ${width}`} />
            </div>
          ))}
        </SidebarContent>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <Skeleton className="size-6 rounded-md" />
          <Skeleton className="h-4 w-32" />
        </header>
        <div className="flex flex-1 flex-col gap-4 p-4 md:p-6 lg:p-8">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-64 w-full" />
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
