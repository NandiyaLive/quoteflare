import Logo from '@/components/common/logo'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'
import { getRouteApi, Link, useMatchRoute } from '@tanstack/react-router'
import {
  BadgeCheckIcon,
  GlobeIcon,
  InboxIcon,
  LayersIcon,
  LayoutDashboardIcon,
  MegaphoneIcon,
  LogOutIcon,
  ReceiptTextIcon,
  RepeatIcon,
  SettingsIcon,
  UsersIcon,
  WrenchIcon,
  type LucideIcon,
} from 'lucide-react'

type NavItem = {
  title: string
  to:
    | '/admin'
    | '/admin/approvals'
    | '/admin/clients'
    | '/admin/invoices'
    | '/admin/leads'
    | '/admin/packages'
    | '/admin/quotes'
    | '/admin/recurring'
    | '/admin/services'
    | '/admin/settings'
  icon: LucideIcon
  exact?: boolean
}

const navGroups: { label?: string; items: NavItem[] }[] = [
  {
    items: [
      {
        title: 'Dashboard',
        to: '/admin',
        icon: LayoutDashboardIcon,
        exact: true,
      },
      { title: 'Approvals', to: '/admin/approvals', icon: BadgeCheckIcon },
    ],
  },
  {
    label: 'Sales',
    items: [
      { title: 'Leads', to: '/admin/leads', icon: MegaphoneIcon },
      { title: 'Quotes', to: '/admin/quotes', icon: InboxIcon },
    ],
  },
  {
    label: 'Billing',
    items: [
      { title: 'Invoices', to: '/admin/invoices', icon: ReceiptTextIcon },
      { title: 'Recurring', to: '/admin/recurring', icon: RepeatIcon },
      { title: 'Clients', to: '/admin/clients', icon: UsersIcon },
    ],
  },
  {
    label: 'Catalog',
    items: [
      { title: 'Services', to: '/admin/services', icon: WrenchIcon },
      { title: 'Packages', to: '/admin/packages', icon: LayersIcon },
    ],
  },
]

const settingsItem: NavItem = {
  title: 'Settings',
  to: '/admin/settings',
  icon: SettingsIcon,
}

// Cloudflare Access serves this path on every host it protects. It clears the
// CF_Authorization cookie and ends the Access session. Local dev has no Access.
const LOGOUT_URL = '/cdn-cgi/access/logout'

const adminRoute = getRouteApi('/admin')

export function AdminSidebar() {
  const matchRoute = useMatchRoute()
  const { isMobile, setOpenMobile } = useSidebar()
  const { pendingApprovals } = adminRoute.useLoaderData()
  const closeMobile = () => isMobile && setOpenMobile(false)

  const navItem = (item: NavItem) => (
    <SidebarMenuItem key={item.to}>
      <SidebarMenuButton
        tooltip={item.title}
        isActive={Boolean(matchRoute({ to: item.to, fuzzy: !item.exact }))}
        render={<Link to={item.to} onClick={closeMobile} />}
      >
        <item.icon />
        <span>{item.title}</span>
      </SidebarMenuButton>
      {item.to === '/admin/approvals' && pendingApprovals > 0 && (
        <SidebarMenuBadge aria-label={`${pendingApprovals} pending`}>
          {pendingApprovals}
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  )

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <div className="flex h-12 items-center px-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
              <Logo
                variant="mark"
                role="img"
                aria-label="Quoteflare"
                className="h-auto w-8 shrink-0 group-data-[collapsible=icon]:w-4"
              />
            </div>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {navGroups.map((group) => (
          <SidebarGroup key={group.label ?? 'top'}>
            {group.label && (
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            )}
            <SidebarGroupContent>
              <SidebarMenu>{group.items.map(navItem)}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          {navItem(settingsItem)}
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="View public site"
              render={
                <Link
                  to="/"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={closeMobile}
                />
              }
            >
              <GlobeIcon />
              <span>View public site</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <li
            role="separator"
            aria-orientation="horizontal"
            className="mt-2 mb-4 h-px bg-sidebar-foreground/20"
          />
          <SidebarMenuItem>
            <SidebarMenuButton
              variant="destructive"
              tooltip="Log out"
              aria-disabled={import.meta.env.DEV || undefined}
              render={
                <a
                  href={import.meta.env.DEV ? undefined : LOGOUT_URL}
                  tabIndex={import.meta.env.DEV ? -1 : undefined}
                />
              }
            >
              <LogOutIcon />
              <span>Log out</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
