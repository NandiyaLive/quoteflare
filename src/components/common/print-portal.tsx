import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

const subscribeNothing = () => () => {}

/**
 * Opens the print dialog with only the PrintPortal content on the page. The
 * print CSS hides every other child of body while the attribute is set.
 * The browser names a saved PDF after the page title, so `title` replaces it
 * until the dialog closes.
 */
export function printPortal(title?: string) {
  const root = document.documentElement
  const pageTitle = document.title
  root.setAttribute('data-printing-quote', '')
  if (title) document.title = title
  window.addEventListener(
    'afterprint',
    () => {
      root.removeAttribute('data-printing-quote')
      document.title = pageTitle
    },
    { once: true },
  )
  window.print()
}

/** Content that is hidden on screen and printed alone by printPortal. */
export function PrintPortal({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  // The copy goes into document.body, which the server lacks.
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  )
  if (!hydrated) return null
  return createPortal(
    <div data-print-quote className={className}>
      {children}
    </div>,
    document.body,
  )
}
