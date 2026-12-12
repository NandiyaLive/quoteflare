import { createFileRoute } from '@tanstack/react-router'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import PageHeader from '@/components/common/page-header'
import { getApiKeys } from '#/server/api-keys-actions'
import { getMcpWrites } from '#/server/mcp-writes-actions'
import { getPushPublicKey } from '#/server/push-actions'
import { getInvoiceEmailTemplate, getSettings } from '#/server/settings-actions'
import { ApiKeys } from './-components/api-keys'
import { InvoiceEmailEditor } from './-components/invoice-email-editor'
import { LogoUpload } from './-components/logo-upload'
import { McpWrites } from './-components/mcp-writes'
import { PushNotifications } from './-components/push-notifications'
import { SettingsForm } from './-components/settings-form'
import { UnsavedChanges } from './-components/unsaved-changes'
import { adminHead } from '#/lib/page-title'

const TABS = ['general', 'invoicing', 'email', 'leads', 'integrations'] as const
type Tab = (typeof TABS)[number]

export const Route = createFileRoute('/admin/settings/')({
  head: () => adminHead('Settings'),
  staticData: { breadcrumb: 'Settings' },
  // The first tab has no `?tab=`.
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => {
    const tab = TABS.find((value) => value === search.tab)
    return tab && tab !== 'general' ? { tab } : {}
  },
  loader: async () => ({
    settings: await getSettings(),
    emailTemplate: await getInvoiceEmailTemplate(),
    pushPublicKey: await getPushPublicKey(),
    apiKeys: await getApiKeys(),
    mcpWrites: await getMcpWrites(),
  }),
  component: SettingsPage,
})

function SettingsPage() {
  const { settings, emailTemplate, pushPublicKey, apiKeys, mcpWrites } =
    Route.useLoaderData()
  const { tab = 'general' } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <UnsavedChanges>
      <PageHeader
        title="Settings"
        description="Your business details, invoicing defaults, client emails, lead alerts and integrations."
      />
      <Tabs
        value={tab}
        onValueChange={(value) =>
          void navigate({
            search: value === 'general' ? {} : { tab: value as Tab },
          })
        }
        className="gap-6"
      >
        <TabsList
          variant="line"
          className="w-full justify-start gap-4 border-b p-0 group-data-[orientation=horizontal]/tabs:h-auto"
        >
          {TABS.map((value) => (
            <TabsTrigger
              key={value}
              value={value}
              className="h-auto flex-none px-0 pt-1 pb-1 font-semibold capitalize group-data-[orientation=horizontal]/tabs:after:-bottom-0.5 group-data-[orientation=horizontal]/tabs:after:h-0.5 group-data-[orientation=horizontal]/tabs:after:bg-primary data-active:text-primary"
            >
              {value}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="general" className="flex max-w-3xl flex-col gap-6">
          <SettingsForm initial={settings.values} section="general" />
          {settings.logoStorage && <LogoUpload logoKey={settings.logoKey} />}
        </TabsContent>
        <TabsContent
          value="invoicing"
          className="flex max-w-3xl flex-col gap-6"
        >
          <SettingsForm initial={settings.values} section="invoicing" />
        </TabsContent>
        <TabsContent value="email" className="flex flex-col gap-6">
          <InvoiceEmailEditor initial={emailTemplate} />
        </TabsContent>
        <TabsContent value="leads" className="flex max-w-3xl flex-col gap-6">
          <SettingsForm initial={settings.values} section="leads" />
          <PushNotifications publicKey={pushPublicKey} />
        </TabsContent>
        <TabsContent value="integrations" className="flex flex-col gap-8">
          <ApiKeys apiKeys={apiKeys} />
          <McpWrites writes={mcpWrites} />
        </TabsContent>
      </Tabs>
    </UnsavedChanges>
  )
}
