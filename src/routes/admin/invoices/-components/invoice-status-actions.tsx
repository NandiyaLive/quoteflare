import { useToday } from '@/components/common/date-text'
import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useConfirm } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { paymentMethods, type InvoiceStatus } from '#/db/schema'
import {
  EMAILABLE_STATUSES,
  INVOICE_TRANSITIONS,
  MAX_PAYMENT_REFERENCE,
  markPaidChange,
  markPaidFormProblem,
  PAYMENT_METHOD_LABELS,
  type MarkPaidForm,
} from '#/lib/invoices'
import {
  changeInvoiceStatusAction,
  sendInvoiceEmailAction,
} from '#/server/invoices-actions'
import { toast } from 'sonner'
import { callAction } from '#/lib/action-errors'

const ACTION_LABELS: Record<InvoiceStatus, (from: InvoiceStatus) => string> = {
  draft: () => 'Back to draft',
  sent: (from) => (from === 'paid' ? 'Undo paid' : 'Mark as sent'),
  paid: () => 'Mark as paid',
  overdue: () => 'Mark as overdue',
  void: () => 'Void',
}

const emptyPayment = (today: string): MarkPaidForm => ({
  paidOn: today,
  method: '',
  reference: '',
})

export function InvoiceStatusActions({
  invoiceId,
  status,
  issueDate,
  disabled = false,
}: {
  invoiceId: string
  status: InvoiceStatus
  /** The paid date cannot be before it. */
  issueDate: string
  disabled?: boolean
}) {
  const router = useRouter()
  const today = useToday()
  const [busy, setBusy] = useState(false)
  const [confirmVoid, setConfirmVoid] = useState(false)
  const [markingPaid, setMarkingPaid] = useState(false)
  const [payment, setPayment] = useState(() => emptyPayment(today))
  const [paymentError, setPaymentError] = useState<{
    field: keyof MarkPaidForm | 'form'
    message: string
  } | null>(null)
  const invalid = (field: keyof MarkPaidForm) => paymentError?.field === field
  const { confirm, dialog } = useConfirm()

  const change = async (next: InvoiceStatus) => {
    setBusy(true)
    try {
      const result = await callAction(
        () =>
          changeInvoiceStatusAction({
            data: { id: invoiceId, status: next, today },
          }),
        'Could not update the invoice status. Try again.',
      )
      if (result?.ok) toast.success('Invoice status updated.')
      else if (result) toast.error(result.error)
      setConfirmVoid(false)
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  // A fixed field drops the error that was about it.
  const editPayment = (update: (current: MarkPaidForm) => MarkPaidForm) => {
    setPayment(update)
    setPaymentError(null)
  }

  const openMarkPaid = () => {
    setPayment(emptyPayment(today))
    setPaymentError(null)
    setMarkingPaid(true)
  }

  const markPaid = async () => {
    const problem = markPaidFormProblem(payment, issueDate, today)
    if (problem) {
      setPaymentError(problem)
      return
    }
    setBusy(true)
    try {
      const result = await callAction(
        () =>
          changeInvoiceStatusAction({
            data: markPaidChange(invoiceId, payment, today),
          }),
        'Could not mark the invoice as paid. Try again.',
      )
      if (!result) return
      if (!result.ok) {
        setPaymentError({ field: 'form', message: result.error })
        return
      }
      toast.success('Invoice marked as paid.')
      setMarkingPaid(false)
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  const send = async () => {
    if (
      !(await confirm({
        title:
          status === 'draft' ? 'Send this invoice?' : 'Resend this invoice?',
        description: 'The client receives an email with a link to the invoice.',
        confirmLabel: status === 'draft' ? 'Send invoice' : 'Resend invoice',
        destructive: false,
      }))
    )
      return
    setBusy(true)
    try {
      const result = await callAction(
        () => sendInvoiceEmailAction({ data: { id: invoiceId } }),
        'Could not send the invoice email. Try again.',
      )
      if (result?.ok) toast.success(`Invoice emailed to ${result.to}.`)
      else if (result) toast.error(result.error)
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  const targets = INVOICE_TRANSITIONS[status]
  if (targets.length === 0) return null

  return (
    <>
      {EMAILABLE_STATUSES.includes(status) && (
        <Button
          type="button"
          disabled={busy || disabled}
          onClick={() => void send()}
        >
          {status === 'draft' ? 'Send to client' : 'Resend to client'}
        </Button>
      )}
      {targets.map((target) => (
        <Button
          key={target}
          type="button"
          variant={target === 'void' ? 'outline' : 'default'}
          disabled={busy || disabled}
          onClick={() =>
            target === 'void'
              ? setConfirmVoid(true)
              : target === 'paid'
                ? openMarkPaid()
                : void change(target)
          }
        >
          {ACTION_LABELS[target](status)}
        </Button>
      ))}
      <Dialog open={confirmVoid} onOpenChange={setConfirmVoid}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Void this invoice?</DialogTitle>
            <DialogDescription>
              A voided invoice cannot be changed again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              Cancel
            </DialogClose>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => void change('void')}
            >
              Void invoice
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={markingPaid} onOpenChange={setMarkingPaid}>
        <DialogContent>
          <form
            noValidate
            className="flex flex-col gap-6"
            onSubmit={(e) => {
              e.preventDefault()
              void markPaid()
            }}
          >
            <DialogHeader>
              <DialogTitle>Mark this invoice as paid</DialogTitle>
              <DialogDescription>
                Record when the money arrived and how. Undo paid clears this
                later.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field data-invalid={invalid('paidOn')}>
                <FieldLabel htmlFor="paid-on">Paid on</FieldLabel>
                <Input
                  id="paid-on"
                  type="date"
                  min={issueDate}
                  max={today}
                  value={payment.paidOn}
                  aria-invalid={invalid('paidOn')}
                  onChange={(e) =>
                    editPayment((p) => ({ ...p, paidOn: e.target.value }))
                  }
                />
              </Field>
              <Field data-invalid={invalid('method')}>
                <FieldLabel htmlFor="payment-method">Method</FieldLabel>
                <Select
                  value={payment.method || null}
                  onValueChange={(method) =>
                    method &&
                    editPayment((p) => ({
                      ...p,
                      method: method as MarkPaidForm['method'],
                    }))
                  }
                >
                  <SelectTrigger
                    id="payment-method"
                    className="w-full"
                    aria-invalid={invalid('method')}
                  >
                    <SelectValue placeholder="Choose a method">
                      {payment.method
                        ? PAYMENT_METHOD_LABELS[payment.method]
                        : null}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {paymentMethods.map((method) => (
                      <SelectItem key={method} value={method}>
                        {PAYMENT_METHOD_LABELS[method]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field data-invalid={invalid('reference')}>
                <FieldLabel htmlFor="payment-reference">
                  Reference, optional
                </FieldLabel>
                <Input
                  id="payment-reference"
                  maxLength={MAX_PAYMENT_REFERENCE}
                  placeholder="Transfer ID or cheque number"
                  value={payment.reference}
                  aria-invalid={invalid('reference')}
                  onChange={(e) =>
                    editPayment((p) => ({ ...p, reference: e.target.value }))
                  }
                />
                <FieldDescription>Only you see the reference.</FieldDescription>
              </Field>
              {paymentError && (
                <FieldError errors={[{ message: paymentError.message }]} />
              )}
            </FieldGroup>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>
                Cancel
              </DialogClose>
              <Button type="submit" disabled={busy}>
                Mark as paid
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  )
}
