import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * The bar of a public quote or invoice, above the document and left out of
 * print. With `stickOnPhones` it sits at the bottom of a phone's screen.
 * The page around it is a flex column.
 */
export function DocumentBar({
  stickOnPhones = false,
  children,
}: {
  stickOnPhones?: boolean
  children: ReactNode
}) {
  return (
    <div
      data-print-hide
      data-testid="document-bar"
      className={cn(
        'mx-auto flex w-full max-w-205 flex-wrap items-center justify-between gap-3 px-5.5 pt-4 sm:p-0',
        stickOnPhones &&
          'max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:order-last max-sm:mt-auto max-sm:border-t max-sm:bg-background max-sm:px-4 max-sm:pt-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]',
      )}
    >
      {children}
    </div>
  )
}
