import { useNavigate } from '@tanstack/react-router'
import { DuplicateButton } from '@/components/common/duplicate-button'
import { todayIso } from '#/lib/invoices'
import { duplicateInvoiceAction } from '#/server/invoices-actions'

export function DuplicateInvoiceButton({
  invoiceId,
  number,
  disabled,
}: {
  invoiceId: string
  number: string
  disabled?: boolean
}) {
  const navigate = useNavigate()
  return (
    <DuplicateButton
      title={`Duplicate ${number}?`}
      description="The copy is a new draft with the next number, issued today. It keeps the client, items, discount, tax, notes, payment link and advance."
      disabled={disabled}
      duplicate={() =>
        duplicateInvoiceAction({ data: { id: invoiceId, today: todayIso() } })
      }
      onCopied={(id) =>
        navigate({
          to: '/admin/invoices/$invoiceId',
          params: { invoiceId: id },
        })
      }
    />
  )
}
