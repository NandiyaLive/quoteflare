import '#/lib/breadcrumbs'
import { getAdminShell } from '#/server/admin-shell-actions'
import { AdminBreadcrumbs } from '@/components/admin/admin-breadcrumbs'
import { AdminPending } from '@/components/admin/admin-pending'
import { AdminSidebar } from '@/components/admin/admin-sidebar'
import ThemeToggle from '@/components/common/theme-toggle'
import { Separator } from '@/components/ui/separator'
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { useEffect } from 'react'
import { markOwnerBrowser } from '#/lib/view-beacon'

export const Route = createFileRoute('/admin')({
  // The admin renders in the browser only. Cloudflare Access protects it and
  // nothing in it needs indexing, so the Worker sends the shell and answers
  // server function calls.
  ssr: false,
  // Identity, the sidebar's approval count and the time zone for
  // `useTimeZone`, in one call. Child navigations reuse it for a minute.
  // Approving or rejecting, and saving the settings, invalidate the router,
  // which loads it again.
  loader: () => getAdminShell(),
  staleTime: 60_000,
  pendingMs: 0,
  pendingComponent: AdminPending,
  // The installed app starts at /admin, so only the admin offers it.
  head: () => ({
    meta: [{ name: 'robots', content: 'noindex' }],
    links: [{ rel: 'manifest', href: '/site.webmanifest' }],
  }),
  staticData: { breadcrumb: 'Admin' },
  component: AdminRoute,
})

function AdminRoute() {
  // So the client link pages do not count the owner's own visits.
  useEffect(markOwnerBrowser, [])
  return (
    <TooltipProvider>
      <SidebarProvider>
        <AdminSidebar />
        <SidebarInset className="min-w-0">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
            <SidebarTrigger className="-ml-1" />
            <Separator
              orientation="vertical"
              className="mr-2 data-vertical:h-4 data-vertical:self-auto"
            />
            <AdminBreadcrumbs />
            <div className="ml-auto">
              <ThemeToggle />
            </div>
          </header>
          <div className="flex flex-1 flex-col p-4 md:p-6 lg:p-8">
            <div className="flex w-full min-w-0 flex-col gap-8">
              <Outlet />
            </div>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}
