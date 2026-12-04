import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TOOLS } from './server'

// Every admin operation has a tool, or a reason not to. A new server function
// fails this test until it is added here.
type Coverage =
  // `phase` means at least one of the tools arrives in that MCP phase.
  { tools: string[]; phase?: 3 | 4 | 5 | 6 } | { without: string }

const SENDING = 'Tools do not send email. Sending happens in the admin.'
const KEYS = 'A key could give itself more permissions.'
const VISITOR = "The visitor's form, guarded by Turnstile."
const TOKEN = 'Takes the secret link token.'
const PUSH = "Needs a subscription made by that device's browser."

const COVERAGE: Record<string, Coverage> = {
  // Overview and identity
  getAdminIdentity: { tools: ['whoami'] },
  getOverview: { tools: ['get_overview'] },

  // Clients
  getClients: { tools: ['list_clients'] },
  getClientDetail: { tools: ['get_client'], phase: 3 },
  saveClientAction: { tools: ['create_client', 'update_client'], phase: 4 },
  setClientArchivedAction: {
    tools: ['archive_client', 'restore_client'],
    phase: 4,
  },

  // Invoices
  getInvoices: { tools: ['list_invoices'] },
  getInvoiceDetail: { tools: ['get_invoice'] },
  getInvoiceFormContext: {
    tools: ['get_defaults', 'list_clients', 'list_services'],
    phase: 3,
  },
  saveInvoiceAction: {
    tools: ['create_invoice_draft', 'update_invoice_draft'],
    phase: 4,
  },
  changeInvoiceStatusAction: { tools: ['change_invoice_status'], phase: 4 },
  setAdvancePaidAction: { tools: ['set_advance_paid'], phase: 4 },
  sendInvoiceEmailAction: { without: SENDING },
  getPublicInvoiceAction: { without: TOKEN },

  // Quotes
  getQuotes: { tools: ['list_quotes', 'export_quotes_csv'], phase: 3 },
  getQuoteDetail: { tools: ['get_quote'], phase: 3 },
  getQuoteSchedulePrefillAction: {
    tools: ['preview_quote_schedule'],
    phase: 3,
  },
  createQuoteAction: { tools: ['create_quote'], phase: 4 },
  saveQuoteEditAction: { tools: ['update_quote'], phase: 4 },
  dismissQuotesAction: { tools: ['dismiss_quotes'], phase: 4 },
  setQuoteStatusAction: { tools: ['reopen_quote'], phase: 4 },
  convertQuoteAction: { tools: ['convert_quote_to_invoice'], phase: 4 },
  sendQuoteAction: { without: SENDING },
  getQuoteConfig: { without: VISITOR },
  submitQuoteAction: { without: VISITOR },
  respondToQuoteAction: {
    without: "Accepting or declining is the client's decision.",
  },
  getPublicQuoteAction: { without: TOKEN },

  // Recurring
  getSchedules: { tools: ['list_recurring_schedules'], phase: 3 },
  getScheduleDetail: { tools: ['get_recurring_schedule'], phase: 3 },
  getRecurringFormContext: {
    tools: ['get_defaults', 'list_clients'],
  },
  saveScheduleAction: {
    tools: ['create_recurring_schedule', 'update_recurring_schedule'],
    phase: 4,
  },
  setScheduleActiveAction: {
    tools: ['pause_recurring_schedule', 'resume_recurring_schedule'],
    phase: 4,
  },

  // Leads
  getLeads: { tools: ['list_leads'], phase: 3 },
  getLeadDetail: { tools: ['get_lead'], phase: 3 },
  findLeadAction: { tools: ['find_lead'], phase: 3 },
  getLeadStats: { tools: ['get_lead_stats'], phase: 3 },
  saveLeadAction: { tools: ['save_lead'], phase: 4 },
  updateLeadDetailsAction: { tools: ['update_lead'], phase: 4 },
  leadAction: { tools: ['apply_lead_action'], phase: 4 },
  makeClientFromLeadAction: { tools: ['make_client_from_lead'], phase: 4 },

  // Services and packages
  getServices: { tools: ['list_services', 'get_service'], phase: 3 },
  getPackages: { tools: ['list_packages', 'get_package'], phase: 3 },
  getCalculatorCatalog: { tools: ['preview_calculator'], phase: 3 },
  saveServiceAction: {
    tools: ['create_service', 'update_service'],
    phase: 5,
  },
  setServiceActiveAction: { tools: ['set_service_active'], phase: 5 },
  reorderServicesAction: { tools: ['reorder_services'], phase: 5 },
  saveCategoriesAction: { tools: ['save_service_categories'], phase: 5 },
  savePackageAction: {
    tools: ['create_package', 'update_package'],
    phase: 5,
  },
  setPackageActiveAction: { tools: ['set_package_active'], phase: 5 },
  reorderPackagesAction: { tools: ['reorder_packages'], phase: 5 },
  savePackageCategoriesAction: {
    tools: ['save_package_categories'],
    phase: 5,
  },

  // Settings
  getSettings: { tools: ['get_settings'], phase: 5 },
  getBranding: { tools: ['get_settings'], phase: 5 },
  getInvoiceEmailTemplate: {
    tools: ['get_invoice_email_template'],
    phase: 5,
  },
  previewInvoiceEmail: { tools: ['preview_invoice_email'], phase: 5 },
  uploadLogo: { tools: ['upload_logo'], phase: 5 },
  updateSettings: { tools: ['update_settings'], phase: 6 },
  updateInvoiceEmailTemplate: {
    tools: ['update_invoice_email_template'],
    phase: 6,
  },

  // Left without a tool
  getApiKeys: { without: KEYS },
  createApiKeyAction: { without: KEYS },
  updateApiKeyPermissionsAction: { without: KEYS },
  revokeApiKeyAction: { without: KEYS },
  getPushPublicKey: { without: PUSH },
  savePushSubscription: { without: PUSH },
  removePushSubscription: { without: PUSH },
}

const src = join(import.meta.dirname, '..')

const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
  .map((file) => readFileSync(join(src, file), 'utf8'))

const count = (pattern: RegExp) =>
  sources.flatMap((source) => [...source.matchAll(pattern)])

const serverFunctions = count(/\bconst (\w+) = createServerFn\b/g).map(
  (match) => match[1],
)

describe('tool coverage', () => {
  it('finds every server function by name', () => {
    expect(serverFunctions).toHaveLength(count(/\bcreateServerFn\(/g).length)
    expect(new Set(serverFunctions).size).toBe(serverFunctions.length)
  })

  it('maps every server function to tools or a reason', () => {
    expect(Object.keys(COVERAGE).sort()).toEqual([...serverFunctions].sort())
  })

  const registered = new Set(TOOLS.map((tool) => tool.name))

  it('has the mapped tools, unless marked with a later phase', () => {
    for (const [name, entry] of Object.entries(COVERAGE)) {
      if (!('tools' in entry)) continue
      const missing = entry.tools.filter((tool) => !registered.has(tool))
      // A finished entry loses its mark.
      expect({ name, pending: missing.length > 0 }).toEqual({
        name,
        pending: entry.phase !== undefined,
      })
    }
  })

  it('registers no tool twice or without a mapping', () => {
    expect(registered.size).toBe(TOOLS.length)
    const mapped = new Set(
      Object.values(COVERAGE).flatMap((entry) =>
        'tools' in entry ? entry.tools : [],
      ),
    )
    expect([...registered].filter((tool) => !mapped.has(tool))).toEqual([])
  })
})
