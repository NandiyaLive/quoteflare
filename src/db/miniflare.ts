import { Miniflare } from 'miniflare'
import { createId } from '#/lib/id'

// A Miniflare instance whose worker does nothing, so a test can reach a fresh
// D1 database (`DB`) and, when asked, an R2 bucket (`FILES`).
export function createTestMiniflare({ r2 = false } = {}) {
  return new Miniflare({
    workers: [
      {
        config: {
          name: 'test',
          compatibilityDate: '2026-12-08',
          manifest: {
            mainModule: 'index.js',
            modules: {
              'index.js': {
                type: 'esm',
                contents:
                  'export default { fetch() { return new Response(null) } }',
              },
            },
          },
          env: {
            DB: { type: 'd1', id: createId() },
            ...(r2 ? { FILES: { type: 'r2', name: createId() } } : {}),
          },
        },
      },
    ],
  })
}
