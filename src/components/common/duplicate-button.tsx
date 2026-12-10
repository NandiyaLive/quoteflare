import { useState } from 'react'
import { CopyIcon } from 'lucide-react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import { callAction } from '#/lib/action-errors'

/**
 * Asks first, then runs `duplicate` and hands the copy's id to `onCopied`.
 * The invoice and quote pages share it.
 */
export function DuplicateButton({
  title,
  description,
  disabled = false,
  duplicate,
  onCopied,
}: {
  title: string
  description: string
  disabled?: boolean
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

  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={busy || disabled}
        onClick={() => void run()}
      >
        <CopyIcon data-icon="inline-start" />
        Duplicate
      </Button>
      {dialog}
    </>
  )
}
