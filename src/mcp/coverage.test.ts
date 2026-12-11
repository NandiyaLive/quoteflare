import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TOOLS } from './server'

// Every admin operation has a tool, or a reason not to. A new server function
// fails this test until it is added here.
type Coverage = { tools: string[] } | { without: string }

const SENDING = 'Tools do not send email. Sending happens in the admin.'
const SETTINGS = 'Settings are managed only in the admin.'
const KEYS = 'A key could give itself more permissions.'
const VISITOR = "The visitor's form, guarded by Turnstile."
const TOKEN = 'Takes the secret link token.'
const PUSH = "Needs a subscription made by that device's browser."

const COVERAGE: Record<string, Coverage> = {
  getAdminIdentity: { tools: ['whoami'] },
  getOverview: { tools: ['get_overview'] },

  getClients: { tools: ['list_clients'] },
  getClientDetail: { tools: ['get_client'] },
  saveClientAction: { tools: ['create_client', 'update_client'] },
  setClientArchivedAction: {
    tools: ['archive_client', 'restore_client'],
  },

  getInvoices: { tools: ['list_invoices'] },
  getInvoiceDetail: { tools: ['get_invoice'] },
  getInvoiceFormContext: {
    tools: ['get_defaults', 'list_clients', 'list_services'],
  },
  saveInvoiceAction: {
    tools: ['create_invoice_draft', 'update_invoice_draft'],
  },
  changeInvoiceStatusAction: { tools: ['change_invoice_status'] },
  setAdvancePaidAction: { tools: ['set_advance_paid'] },
  duplicateInvoiceAction: {
    without: 'Not built yet. get_invoice and create_invoice_draft make a copy.',
  },
  sendInvoiceEmailAction: { without: SENDING },
  getPublicInvoiceAction: { without: TOKEN },

  getQuotes: { tools: ['list_quotes', 'export_quotes_csv'] },
  getQuoteDetail: { tools: ['get_quote'] },
  getQuoteSchedulePrefillAction: {
    tools: ['preview_quote_schedule'],
  },
  getQuoteEditorContext: {
    tools: ['get_defaults', 'list_clients', 'list_services'],
  },
  createQuoteAction: { tools: ['create_quote'] },
  saveQuoteEditAction: { tools: ['update_quote'] },
  dismissQuotesAction: { tools: ['dismiss_quotes'] },
  setQuoteStatusAction: { tools: ['reopen_quote'] },
  convertQuoteAction: { tools: ['convert_quote_to_invoice'] },
  duplicateQuoteAction: {
    without: 'Not built yet. get_quote and create_quote make a copy.',
  },
  sendQuoteAction: { without: SENDING },
  getQuoteConfig: { without: VISITOR },
  submitQuoteAction: { without: VISITOR },
  respondToQuoteAction: {
    without: "Accepting or declining is the client's decision.",
  },
  getPublicQuoteAction: { without: TOKEN },

  getSchedules: { tools: ['list_recurring_schedules'] },
  getScheduleDetail: { tools: ['get_recurring_schedule'] },
  getRecurringFormContext: {
    tools: ['get_defaults', 'list_clients'],
  },
  saveScheduleAction: {
    tools: ['create_recurring_schedule', 'update_recurring_schedule'],
  },
  setScheduleActiveAction: {
    tools: ['pause_recurring_schedule', 'resume_recurring_schedule'],
  },

  getLeads: { tools: ['list_leads'] },
  getLeadDetail: { tools: ['get_lead'] },
  findLeadAction: { tools: ['find_lead'] },
  getLeadStats: { tools: ['get_lead_stats'] },
  saveLeadAction: { tools: ['save_lead'] },
  updateLeadDetailsAction: { tools: ['update_lead'] },
  leadAction: { tools: ['apply_lead_action'] },
  makeClientFromLeadAction: { tools: ['make_client_from_lead'] },

  getServices: { tools: ['list_services', 'get_service'] },
  getPackages: { tools: ['list_packages', 'get_package'] },
  getCalculatorCatalog: { tools: ['preview_calculator'] },
  saveServiceAction: {
    tools: ['create_service', 'update_service'],
  },
  setServiceActiveAction: { tools: ['set_service_active'] },
  reorderServicesAction: { tools: ['reorder_services'] },
  saveCategoriesAction: { tools: ['save_service_categories'] },
  savePackageAction: {
    tools: ['create_package', 'update_package'],
  },
  setPackageActiveAction: { tools: ['set_package_active'] },
  reorderPackagesAction: { tools: ['reorder_packages'] },
  savePackageCategoriesAction: {
    tools: ['save_package_categories'],
  },

  getApprovals: { tools: ['list_approvals'] },
  getApprovalDetail: { tools: ['get_approval'] },
  getPendingApprovalCount: { tools: ['list_approvals'] },
  approveApprovalAction: { without: 'Approval has to come from the owner.' },
  rejectApprovalAction: { without: 'Approval has to come from the owner.' },

  // Settings, including the logo, stay in the admin.
  getSettings: { without: SETTINGS },
  getBranding: { without: SETTINGS },
  getTimeZone: { tools: ['get_defaults'] },
  getInvoiceEmailTemplate: { without: SETTINGS },
  previewInvoiceEmail: { without: SETTINGS },
  updateSettings: { without: SETTINGS },
  updateInvoiceEmailTemplate: { without: SETTINGS },
  uploadLogo: { without: SETTINGS },

  getApiKeys: { without: KEYS },
  getMcpWrites: {
    without: 'The record of what keys changed is for the admin.',
  },
  createApiKeyAction: { without: KEYS },
  updateApiKeyPermissionsAction: { without: KEYS },
  revokeApiKeyAction: { without: KEYS },
  getPushPublicKey: { without: PUSH },
  savePushSubscription: { without: PUSH },
  removePushSubscription: { without: PUSH },
}

// Tools for something the admin has no server function for.
const WITHOUT_FUNCTION = [
  // Calls importServices, as scripts/import-services.ts does.
  'import_catalog',
]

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

  it('has every mapped tool', () => {
    for (const [name, entry] of Object.entries(COVERAGE)) {
      if (!('tools' in entry)) continue
      const missing = entry.tools.filter((tool) => !registered.has(tool))
      expect({ name, missing }).toEqual({ name, missing: [] })
    }
  })

  it('registers no tool twice or without a mapping', () => {
    expect(registered.size).toBe(TOOLS.length)
    const mapped = new Set([
      ...WITHOUT_FUNCTION,
      ...Object.values(COVERAGE).flatMap((entry) =>
        'tools' in entry ? entry.tools : [],
      ),
    ])
    expect([...registered].filter((tool) => !mapped.has(tool))).toEqual([])
  })
})
