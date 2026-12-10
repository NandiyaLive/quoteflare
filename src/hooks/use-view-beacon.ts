import { useEffect, useRef } from 'react'
import { sendViewBeacon, type ViewKind } from '#/lib/view-beacon'

/** Sends one view beacon after hydration. Effects never run on the server. */
export function useViewBeacon(kind: ViewKind, token: string) {
  const sent = useRef<string | null>(null)
  useEffect(() => {
    // Strict mode runs effects twice in development.
    if (sent.current === token) return
    sent.current = token
    sendViewBeacon(kind, token)
  }, [kind, token])
}
