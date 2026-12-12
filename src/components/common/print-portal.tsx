import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

const subscribeNothing = () => () => {}

/**
 * Prints the page. The browser names a saved PDF after the page title, so
 * `title` replaces it while the print dialog is open.
 */
export function printNamed(title: string) {
  const pageTitle = document.title
  document.title = title
  window.addEventListener(
    'afterprint',
    () => {
      document.title = pageTitle
    },
    { once: true },
  )
  window.print()
}

/** Print CSS hides every other child of body while the attribute is set. */
export function printPortal(title: string) {
  const root = document.documentElement
  root.setAttribute('data-printing-quote', '')
  window.addEventListener(
    'afterprint',
    () => root.removeAttribute('data-printing-quote'),
    { once: true },
  )
  printNamed(title)
}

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
