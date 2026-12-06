import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { createDb } from '#/db'
import { requireAdmin } from './admin-middleware'
import { listMcpWrites } from './mcp-writes'

export const getMcpWrites = createServerFn()
  .middleware([requireAdmin])
  .handler(() => listMcpWrites(createDb(env.DB)))
