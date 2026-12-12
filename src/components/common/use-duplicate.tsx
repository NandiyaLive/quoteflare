import { useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/common/confirm-dialog'
import { callAction } from '#/lib/action-errors'

/**
 * Asks first, then runs `duplicate` and hands the copy's id to `onCopied`.
 * The invoice and quote pages share it. Render `dialog` once.
 */
export function useDuplicate({
  title,
  description,
  duplicate,
  onCopied,
}: {
  title: string
  description: string
  duplicate: () => Promise<
    { ok: true; id: string } | { ok: false; error: string }
  >
  onCopied: (id: string) => Promise<void> | void
}) {
  const [busy, setBusy] = useState(false)
  const { confirm, dialog } = useConfirm()

  const run = async () => {
    if (
      !(await confirm({
        title,
        description,
        confirmLabel: 'Duplicate',
        destructive: false,
      }))
    )
      return
    setBusy(true)
    try {
      const result = await callAction(
        duplicate,
        'Could not make the copy. Try again.',
      )
      if (!result) return
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success('Copy created.')
      await onCopied(result.id)
    } finally {
      setBusy(false)
    }
  }

  return { run, busy, dialog }
}
