import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '#/db'
import { createTestD1 } from '#/db/test-db'
import { bumpCatalogueVersion } from './catalogue-version'
import { isCacheablePage, withPageCache } from './page-cache'

let d1: D1Database
let db: Db
let dispose: () => Promise<void>

beforeAll(async () => {
  const test = await createTestD1()
  d1 = test.d1
  db = createDb(d1)
  dispose = test.dispose
  await db.insert(schema.settings).values({ id: 'main', businessName: 'Acme' })
})

afterAll(() => dispose())

const fakeCache = () => {
  const entries = new Map<string, Response>()
  const cache = {
    match: async (request: Request) => entries.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => {
      entries.set(request.url, response)
    },
  } as unknown as Cache
  return { cache, entries }
}

const html = (body: string, init: ResponseInit = {}) =>
  new Response(body, {
    ...init,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...init.headers },
  })

const visit = (
  cache: Cache,
  url = 'http://x/',
  render = () => html('<p>page</p>'),
  buildId = 'b1',
) => {
  const pending: Promise<unknown>[] = []
  const run = async () => {
    const response = await withPageCache(new Request(url), d1, render, {
      cache,
      buildId,
      waitUntil: (work) => pending.push(work),
    })
    await Promise.all(pending)
    return response
  }
  return run()
}

describe('isCacheablePage', () => {
  it('accepts only a plain GET of the calculator', () => {
    expect(isCacheablePage(new Request('http://x/'))).toBe(true)
    expect(isCacheablePage(new Request('http://x/?step=2'))).toBe(false)
    expect(isCacheablePage(new Request('http://x/scope'))).toBe(false)
    expect(isCacheablePage(new Request('http://x/', { method: 'POST' }))).toBe(
      false,
    )
  })
})

describe('withPageCache', () => {
  it('renders once, then serves the stored page without rendering', async () => {
    const { cache, entries } = fakeCache()
    let renders = 0
    const render = () => {
      renders += 1
      return html('<p>page</p>')
    }

    const first = await visit(cache, 'http://x/', render)
    expect(first.headers.get('X-Page-Cache')).toBe('miss')
    expect(await first.text()).toBe('<p>page</p>')
    expect(entries.size).toBe(1)
    const [stored] = entries.values()
    expect(stored.headers.get('Cache-Control')).toBe('public, max-age=300')

    const second = await visit(cache, 'http://x/', render)
    expect(second.headers.get('X-Page-Cache')).toBe('hit')
    expect(second.headers.get('Cache-Control')).toBe('private, no-cache')
    expect(await second.text()).toBe('<p>page</p>')
    expect(renders).toBe(1)
  })

  it('misses after a catalogue write and after a new build', async () => {
    const { cache } = fakeCache()
    let renders = 0
    const render = () => {
      renders += 1
      return html(`<p>render ${renders}</p>`)
    }
    await visit(cache, 'http://x/', render)
    await visit(cache, 'http://x/', render)
    expect(renders).toBe(1)

    await bumpCatalogueVersion(db)
    const changed = await visit(cache, 'http://x/', render)
    expect(changed.headers.get('X-Page-Cache')).toBe('miss')
    expect(renders).toBe(2)

    const deployed = await visit(cache, 'http://x/', render, 'b2')
    expect(deployed.headers.get('X-Page-Cache')).toBe('miss')
    expect(renders).toBe(3)
  })

  it('stores only 200 HTML without cookies', async () => {
    const { cache, entries } = fakeCache()
    await visit(cache, 'http://x/', () => html('gone', { status: 404 }))
    await visit(cache, 'http://x/', () => new Response('{}', { status: 200 }))
    await visit(cache, 'http://x/', () =>
      html('hi', { headers: { 'Set-Cookie': 'a=b' } }),
    )
    expect(entries.size).toBe(0)
  })

  it('renders without caching other pages, no cache, or no settings row', async () => {
    const { cache, entries } = fakeCache()
    const other = await visit(cache, 'http://x/scope')
    expect(other.headers.get('X-Page-Cache')).toBeNull()

    const none = await withPageCache(
      new Request('http://x/'),
      d1,
      () => html('x'),
      { cache: undefined },
    )
    expect(none.headers.get('X-Page-Cache')).toBeNull()
    expect(entries.size).toBe(0)

    await db.delete(schema.settings)
    const bare = await visit(cache)
    expect(bare.headers.get('X-Page-Cache')).toBeNull()
    expect(entries.size).toBe(0)
  })

  it('reads one D1 query on a hit', async () => {
    await db
      .insert(schema.settings)
      .values({ id: 'main', businessName: 'Acme' })
    const { cache } = fakeCache()
    await visit(cache)
    let statements = 0
    const wrap = (statement: D1PreparedStatement): D1PreparedStatement =>
      new Proxy(statement, {
        get(target, prop) {
          if (prop === 'bind') {
            return (...values: unknown[]) => wrap(target.bind(...values))
          }
          if (['run', 'all', 'raw', 'first'].includes(prop as string)) {
            return (...args: unknown[]) => {
              statements += 1
              const run = Reflect.get(target, prop, target) as (
                ...args: unknown[]
              ) => unknown
              return run.apply(target, args)
            }
          }
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    const counting = new Proxy(d1, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => wrap(target.prepare(sql))
        }
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }) as D1Database
    const response = await withPageCache(
      new Request('http://x/'),
      counting,
      () => html('never'),
      { cache, buildId: 'b1' },
    )
    expect(response.headers.get('X-Page-Cache')).toBe('hit')
    expect(statements).toBe(1)
  })
})
