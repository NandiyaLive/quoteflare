import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { createDb } from '#/db'
import { requireAdmin } from './admin-middleware'
import { countPendingApprovals } from './mcp-approvals'
import { loadSettings } from './settings'

/**
 * Everything the admin layout needs in one call: who is signed in, the count
 * for the sidebar badge and the time zone for `useTimeZone`.
 */
export const getAdminShell = createServerFn()
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    const db = createDb(env.DB)
    const [pendingApprovals, settings] = await Promise.all([
      countPendingApprovals(db, new Date()),
      loadSettings(db),
    ])
    return {
      admin: context.admin,
      pendingApprovals,
      timeZone: settings.values.timeZone,
    }
  })
