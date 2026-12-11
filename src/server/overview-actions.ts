import { loadToday } from './settings'
import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { createDb } from '#/db'
import { requireAdmin } from './admin-middleware'
import { loadOverview } from './overview'

export const getOverview = createServerFn()
  .middleware([requireAdmin])
  .handler(async () => {
    const db = createDb(env.DB)
    return loadOverview(db, await loadToday(db))
  })
