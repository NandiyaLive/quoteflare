/**
 * Set in the browser on any visit to /admin. While it is set, the client link
 * pages send no view beacon, so the owner's own visits are not counted. It
 * works per browser: a device that never opened /admin still counts.
 */
export const OWNER_FLAG_KEY = 'quoteflare:owner'

export function markOwnerBrowser() {
  try {
    window.localStorage.setItem(OWNER_FLAG_KEY, '1')
  } catch {
    // Storage can be blocked. The owner's visits then count as views.
  }
}

export function isOwnerBrowser() {
  try {
    return window.localStorage.getItem(OWNER_FLAG_KEY) !== null
  } catch {
    return false
  }
}

export type ViewKind = 'invoice' | 'quote'

/** Tells the server the client opened the link. Never throws. */
export function sendViewBeacon(kind: ViewKind, token: string) {
  if (isOwnerBrowser()) return false
  const body = JSON.stringify({ kind, token })
  try {
    if (typeof navigator.sendBeacon === 'function') {
      return navigator.sendBeacon(
        '/api/views',
        new Blob([body], { type: 'application/json' }),
      )
    }
    void fetch('/api/views', {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
    }).catch(() => undefined)
    return true
  } catch {
    return false
  }
}
