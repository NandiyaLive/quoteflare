import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
} from 'react'
import { useBlocker } from '@tanstack/react-router'
import { useConfirm } from '@/components/common/confirm-dialog'

type Report = (key: string, unsaved: boolean) => void

const UnsavedContext = createContext<Report>(() => {})

/** Tells the page that a form holds changes that are not saved. */
export function useReportUnsaved(key: string, unsaved: boolean) {
  const report = useContext(UnsavedContext)
  useEffect(() => {
    report(key, unsaved)
    return () => report(key, false)
  }, [report, key, unsaved])
}

/**
 * Asks before a tab switch or a move to another page drops unsaved changes in
 * any form below it, and before a reload or a closed tab.
 */
export function UnsavedChanges({ children }: { children: React.ReactNode }) {
  const unsaved = useRef(new Set<string>())
  const report = useCallback<Report>((key, value) => {
    if (value) unsaved.current.add(key)
    else unsaved.current.delete(key)
  }, [])
  const { confirm, dialog } = useConfirm()

  useBlocker({
    shouldBlockFn: async ({ current, next }) => {
      if (unsaved.current.size === 0) return false
      // Other search params, such as a table's filters, keep the forms.
      const tabOf = (search: object) => (search as { tab?: string }).tab
      if (
        current.pathname === next.pathname &&
        tabOf(current.search) === tabOf(next.search)
      ) {
        return false
      }
      return !(await confirm({
        title: 'Leave without saving?',
        description: 'Your changes to these settings are not saved yet.',
        confirmLabel: 'Leave',
      }))
    },
    enableBeforeUnload: () => unsaved.current.size > 0,
  })

  return (
    <UnsavedContext value={report}>
      {children}
      {dialog}
    </UnsavedContext>
  )
}
