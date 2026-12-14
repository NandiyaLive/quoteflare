import { createDb } from '#/db'
import { BUILD_ID } from '#/lib/build-id'
import { readCatalogueVersion } from './catalogue-version'

export const PAGE_CACHE_SECONDS = 300

/**
 * What the visitor's browser is told. The stored copy needs a public max-age
 * for the Cache API, but sent as is, Cloudflare's Browser Cache TTL raises it,
 * and a browser would keep a page whose assets a later deploy removes.
 */
const BROWSER_CACHE_CONTROL = 'private, no-cache'

/** The part of the Cache API this file uses, so tests can pass a fake. */
export type PageCache = Pick<Cache, 'match' | 'put'>

const defaultCache = (): PageCache | undefined =>
  typeof caches === 'undefined'
    ? undefined
    : (caches as unknown as { default: Cache }).default

/** Pages whose HTML depends only on the catalogue, so one copy serves everyone. */
export const isCacheablePage = (request: Request) => {
  const url = new URL(request.url)
  return (
    request.method === 'GET' &&
    url.pathname === '/' &&
    url.search === '' &&
    !request.headers.has('Authorization')
  )
}

type Options = {
  cache?: PageCache
  buildId?: string
  waitUntil?: (work: Promise<unknown>) => void
}

/**
 * Serves the rendered page from the Cache API. The key holds the build and the
 * catalogue version: a deploy changes the asset names the page links, and a
 * catalogue or settings write changes what it shows. A hit costs one D1 query
 * (the version read) and runs no React. A miss renders as usual and stores the
 * page for the next visit. The `X-Page-Cache` header says which happened.
 */
export async function withPageCache(
  request: Request,
  d1: D1Database,
  render: () => Response | Promise<Response>,
  {
    cache = defaultCache(),
    buildId = BUILD_ID,
    waitUntil = () => {},
  }: Options = {},
): Promise<Response> {
  if (!cache || !isCacheablePage(request)) return render()

  const version = await readCatalogueVersion(createDb(d1))
  if (version === null) return render()

  const key = new Request(
    `https://page.internal/${encodeURIComponent(buildId)}/${version}${new URL(request.url).pathname}`,
  )
  try {
    const hit = await cache.match(key)
    if (hit) {
      const response = new Response(hit.body, hit)
      response.headers.set('Cache-Control', BROWSER_CACHE_CONTROL)
      response.headers.set('X-Page-Cache', 'hit')
      return response
    }
  } catch (error) {
    console.error('page cache read failed', error)
  }

  const response = await render()
  const html = response.headers.get('Content-Type')?.includes('text/html')
  if (response.status !== 200 || !html || response.headers.has('Set-Cookie')) {
    return response
  }
  const stored = new Response(response.clone().body, response)
  stored.headers.set('Cache-Control', `public, max-age=${PAGE_CACHE_SECONDS}`)
  waitUntil(
    cache.put(key, stored).catch((error: unknown) => {
      console.error('page cache write failed', error)
    }),
  )
  const rendered = new Response(response.body, response)
  rendered.headers.set('X-Page-Cache', 'miss')
  return rendered
}
