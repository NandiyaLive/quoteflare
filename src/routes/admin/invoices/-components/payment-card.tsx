import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatLongDate } from '@/lib/format'
import type { PaymentMethod } from '#/db/schema'
import { PAYMENT_METHOD_LABELS } from '#/lib/invoices'

/** How a paid invoice was paid. Invoices paid before the date was kept have none of it. */
export function PaymentCard({
  paidOn,
  method,
  reference,
}: {
  paidOn: string | null
  method: PaymentMethod | null
  reference: string
}) {
  const rows = (
    [
      ['Paid on', paidOn ? formatLongDate(paidOn) : 'Date not recorded'],
      ['Method', method ? PAYMENT_METHOD_LABELS[method] : 'Not recorded'],
      ['Reference', reference],
    ] as const
  ).filter(([, value]) => value)
  return (
    <Card data-testid="invoice-payment">
      <CardHeader>
        <CardTitle>Payment</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="wrap-break-word">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}
