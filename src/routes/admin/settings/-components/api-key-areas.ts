import type { ApiArea, ApiLevel } from '#/lib/api-keys'

export const areaDetails: Record<ApiArea, { label: string; help: string }> = {
  clients: {
    label: 'Clients',
    help: 'Write adds creating, editing, archiving and restoring.',
  },
  invoices: {
    label: 'Invoices',
    help: 'Write adds drafts, status changes and advance payments.',
  },
  quotes: {
    label: 'Quotes',
    help: 'Read includes export. Write adds creating, editing, dismissing and reopening.',
  },
  recurring: {
    label: 'Recurring',
    help: 'Write adds creating, editing, pausing and resuming schedules.',
  },
  leads: {
    label: 'Leads',
    help: 'Read includes statistics. Write adds saving, editing and actions.',
  },
  catalogue: {
    label: 'Catalogue',
    help: 'Services and packages. Write adds editing them, categories, the logo and import.',
  },
  settings: {
    label: 'Settings',
    help: 'Read includes bank details. Changes always need your approval.',
  },
}

export const levelLabels: Record<ApiLevel, string> = {
  none: 'None',
  read: 'Read',
  write: 'Write',
}
