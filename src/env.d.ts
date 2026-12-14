// Bindings and vars that wrangler.toml leaves out (the R2 block is commented
// out), so `wrangler types` does not generate them. Both declarations are needed
// because the generated global Env does not extend Cloudflare.Env.
declare namespace Cloudflare {
  interface Env {
    FILES?: R2Bucket
    ACCESS_TEAM_DOMAIN: string
    TURNSTILE_SITE_KEY: string
    EMAIL_FROM: string
    APP_ORIGIN: string
    ALLOWED_ORIGINS: string
    VAPID_PUBLIC_KEY?: string
    VAPID_PRIVATE_KEY?: string
    DAILY_RECURRING_LIMIT?: string
    DAILY_INVOICE_REMINDER_LIMIT?: string
    DAILY_QUOTE_REMINDER_LIMIT?: string
    DAILY_PUSH_DEVICE_LIMIT?: string
  }
}

interface Env {
  FILES?: R2Bucket
  ACCESS_TEAM_DOMAIN: string
  TURNSTILE_SITE_KEY: string
  EMAIL_FROM: string
  APP_ORIGIN: string
  ALLOWED_ORIGINS: string
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  DAILY_RECURRING_LIMIT?: string
  DAILY_INVOICE_REMINDER_LIMIT?: string
  DAILY_QUOTE_REMINDER_LIMIT?: string
  DAILY_PUSH_DEVICE_LIMIT?: string
}

/** Set by `vite.config.ts` at build time. Undefined under Vitest. */
declare const __BUILD_ID__: string | undefined
