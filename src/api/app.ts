import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { createDb } from '#/db'
import { handleMcp } from '#/mcp/handler'
import { MAX_PUBLIC_BODY_BYTES, quoteRequestSchema } from '#/lib/quotes'
import { loadPublicCatalogue } from '#/server/calculator'
import { readCatalogueVersion } from '#/server/catalogue-version'
import { queueQuoteEmails } from '#/jobs/messages'
import { submitQuote } from '#/server/quotes'
import { verifyTurnstile } from '#/server/turnstile'
import { recordView, sendViewPush, viewBeaconSchema } from '#/server/views'
import { applyEmailEvent } from './email-events'
import { verifyWebhookSignature } from './webhook-signature'

type Deps = { fetcher?: typeof fetch }

const parseAllowedOrigins = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean)

/** Runs the work after the response. Without an execution context (tests) it is left to finish on its own. */
const waitUntil = (c: Context, work: Promise<unknown>) => {
  try {
    c.executionCtx.waitUntil(work)
  } catch {
    void work
  }
}

export function createApi({ fetcher = fetch }: Deps = {}) {
  const app = new Hono<{ Bindings: Env }>().basePath('/api')

  app.use(
    '/public/*',
    cors({
      origin: (origin, c) =>
        parseAllowedOrigins(c.env.ALLOWED_ORIGINS).includes(origin)
          ? origin
          : '',
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
      maxAge: 86400,
    }),
  )

  const tooLarge = bodyLimit({
    maxSize: MAX_PUBLIC_BODY_BYTES,
    onError: (c) => c.json({ ok: false, error: 'The body is too large.' }, 413),
  })
  app.use('/public/*', tooLarge)
  app.use('/webhooks/*', tooLarge)
  app.use('/views', tooLarge)

  // Checks its own Host, Origin, key and body size. No CORS.
  app.all('/mcp', (c) => handleMcp(c.req.raw, c.env, { fetcher }))

  app.post('/webhooks/resend', async (c) => {
    const body = await c.req.text()
    const valid = await verifyWebhookSignature(
      c.env.RESEND_WEBHOOK_SECRET,
      {
        id: c.req.header('svix-id') ?? null,
        timestamp: c.req.header('svix-timestamp') ?? null,
        signature: c.req.header('svix-signature') ?? null,
      },
      body,
    )
    if (!valid) return c.json({ error: 'Invalid signature.' }, 401)

    let payload: unknown
    try {
      payload = JSON.parse(body)
    } catch {
      return c.json({ error: 'The body is not valid JSON.' }, 400)
    }
    const result = await applyEmailEvent(createDb(c.env.DB), payload)
    return c.json({ result })
  })

  // The beacon the /i/ and /q/ pages send after they load. It answers 204
  // whatever happened, so it says nothing about which tokens exist.
  app.post('/views', async (c) => {
    let input: unknown
    try {
      input = JSON.parse(await c.req.text())
    } catch {
      return c.body(null, 204)
    }
    const parsed = viewBeaconSchema.safeParse(input)
    if (!parsed.success) return c.body(null, 204)
    const db = createDb(c.env.DB)
    const view = await recordView(db, parsed.data)
    if (view?.first) {
      const push = sendViewPush(db, view, {
        vapidPublicKey: c.env.VAPID_PUBLIC_KEY,
        vapidPrivateKey: c.env.VAPID_PRIVATE_KEY,
        origin: c.env.APP_ORIGIN || new URL(c.req.url).origin,
        fetcher,
      }).catch((error: unknown) => console.error('view push failed', error))
      waitUntil(c, push)
    }
    return c.body(null, 204)
  })

  app.get('/public/services', async (c) => {
    const db = createDb(c.env.DB)
    const version = await readCatalogueVersion(db)
    // A catalogue or settings write changes the version, and with it the tag.
    const headers: Record<string, string> = {
      'Cache-Control': 'public, max-age=60',
    }
    if (version !== null) {
      const etag = `"catalogue-${version}"`
      headers.ETag = etag
      if (c.req.header('If-None-Match') === etag) {
        return c.body(null, 304, headers)
      }
    }
    return c.json(await loadPublicCatalogue(db, { version }), 200, headers)
  })

  app.post('/public/quote', async (c) => {
    let input: unknown
    try {
      input = await c.req.json()
    } catch {
      return c.json({ ok: false, error: 'The body is not valid JSON.' }, 400)
    }
    const parsed = quoteRequestSchema.safeParse(input)
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error: parsed.error.issues[0]?.message ?? 'The request is invalid.',
        },
        400,
      )
    }
    const ip = c.req.header('cf-connecting-ip')
    const db = createDb(c.env.DB)
    const result = await submitQuote(
      db,
      parsed.data,
      () =>
        verifyTurnstile(
          c.env.TURNSTILE_SECRET,
          parsed.data.turnstileToken,
          ip,
          fetcher,
        ),
      (id) => queueQuoteEmails(c.env.JOBS, id),
    )
    return c.json(result, result.ok ? 201 : 400)
  })

  app.notFound((c) => c.json({ error: 'Not found.' }, 404))
  app.onError((error, c) => {
    console.error('api error', error)
    return c.json({ error: 'Something went wrong.' }, 500)
  })

  return app
}
