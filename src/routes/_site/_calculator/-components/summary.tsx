import { useState } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { formatDateStamp } from '#/lib/format'
import {
  ArrowRightIcon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon,
} from 'lucide-react'
import { useConfirm } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { includedServiceIds } from '#/lib/calculator'
import { bpsToPercent } from '#/lib/decimal'
import type { PricingBreakdown } from '#/lib/pricing'
import { BILLING_LABELS } from '#/lib/services'
import { useCalculator } from './calculator-context'
import { CurrencyPicker } from './currency-picker'

function LocalQuotes() {
  const { localQuotes, loadLocalQuote, removeLocalQuote, money } =
    useCalculator()
  if (localQuotes.length === 0) return null
  return (
    <Card className="[--card-spacing:--spacing(5)]">
      <CardHeader>
        <CardTitle>Saved in this browser</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-3">
          {localQuotes.map((quote) => (
            <li key={quote.id} className="flex items-center gap-2">
              <div className="min-w-0 flex-1 text-sm">
                <p className="truncate font-medium">
                  {quote.name || 'Untitled quote'}
                </p>
                <p className="truncate text-muted-foreground">
                  {money(quote.total)} · {formatDateStamp(quote.savedAt)}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => loadLocalQuote(quote.id)}
              >
                Load
              </Button>
              <Button
                variant="destructive"
                size="icon-sm"
                aria-label="Delete saved quote"
                onClick={() => removeLocalQuote(quote.id)}
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

function SaveQuoteDialog() {
  const { saveLocalQuote } = useCalculator()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const trimmed = name.trim()

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setName('')
      }}
    >
      <DialogTrigger render={<Button variant="outline" />}>
        <SaveIcon />
        Save in this browser
      </DialogTrigger>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!trimmed) return
            saveLocalQuote(trimmed)
            setOpen(false)
          }}
        >
          <DialogHeader>
            <DialogTitle>Save quote</DialogTitle>
            <DialogDescription>
              Name this selection. It stays in this browser, and you can load it
              back into the calculator later.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="local-quote-name">Name</FieldLabel>
            <Input
              id="local-quote-name"
              value={name}
              maxLength={60}
              autoFocus
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              Cancel
            </DialogClose>
            <Button type="submit" disabled={!trimmed}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Row({
  label,
  value,
  strong,
}: {
  label: string
  value: string
  strong?: boolean
}) {
  return (
    <div
      className={cn(
        'flex justify-between gap-4',
        strong ? 'text-lg font-semibold' : 'text-sm',
      )}
    >
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

type SummaryProps = {
  breakdown: PricingBreakdown
  taxRateBps: number
}

/** The estimate and its actions, shown in the side card and the phone sheet. */
function SummaryBody({
  breakdown,
  taxRateBps,
  onNavigate,
}: SummaryProps & { onNavigate?: () => void }) {
  const { money, catalog, displayCurrency, reset } = useCalculator()
  const { confirm, dialog } = useConfirm()
  const { recurring } = breakdown
  const hasRecurring = recurring.lines.length > 0
  const { pathname } = useLocation()
  const onScope = pathname.replace(/(.)\/$/, '$1') === '/scope'

  return (
    <>
      <CurrencyPicker />
      {breakdown.lines.length === 0 && !hasRecurring && (
        <p className="text-sm text-muted-foreground">Nothing selected yet.</p>
      )}
      <dl className="flex flex-col gap-2 empty:hidden">
        {breakdown.lines.map((line) => (
          <div
            key={line.serviceId}
            className="flex justify-between gap-4 text-sm text-muted-foreground"
          >
            <dt>
              {line.name}
              {line.quantity > 1 && ` x ${line.quantity}`}
            </dt>
            <dd>{money(line.amount)}</dd>
          </div>
        ))}
      </dl>
      <Separator />
      <dl className="flex flex-col gap-2">
        <Row label="Subtotal" value={money(breakdown.subtotal)} />
        <Row
          label={`Tax (${bpsToPercent(taxRateBps)}%)`}
          value={money(breakdown.taxAmount)}
        />
        <Row label="Total" value={money(breakdown.total)} strong />
      </dl>
      {hasRecurring && (
        <>
          <Separator />
          <p className="-mb-2 text-sm font-medium">Recurring charges</p>
          <dl className="flex flex-col gap-2">
            {recurring.lines.map((line) => (
              <div
                key={line.serviceId}
                className="flex justify-between gap-4 text-sm text-muted-foreground"
              >
                <dt>
                  {line.name} ({BILLING_LABELS[line.billing].toLowerCase()})
                  {line.quantity > 1 && ` x ${line.quantity}`}
                </dt>
                <dd>{money(line.amount)}</dd>
              </div>
            ))}
            <Row label="Recurring tax" value={money(recurring.taxAmount)} />
            <Row label="Recurring total" value={money(recurring.total)} />
          </dl>
        </>
      )}
      {displayCurrency !== catalog.currency && (
        <p className="text-xs text-muted-foreground">
          Converted from {catalog.currency} at today&apos;s rate. Your quote is
          issued in {catalog.currency}.
        </p>
      )}
      <div className="flex flex-col gap-2">
        {onScope && (
          <Button
            nativeButton={false}
            render={<Link to="/review" onClick={onNavigate} />}
          >
            Review quote
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        )}
        {breakdown.lines.length > 0 && (
          <>
            <SaveQuoteDialog />
            <Button
              variant="ghost"
              onClick={async () => {
                const ok = await confirm({
                  title: 'Clear the calculator?',
                  description:
                    'This removes every selected service. Quotes saved in this browser are kept.',
                  confirmLabel: 'Clear',
                })
                if (ok) reset()
              }}
            >
              <RotateCcwIcon data-icon="inline-start" />
              Clear calculator
            </Button>
          </>
        )}
      </div>
      {dialog}
    </>
  )
}

/** The total and the next step, pinned to the bottom of a phone screen. */
function MobileBar(props: SummaryProps) {
  const { catalog, state, chosen, money } = useCalculator()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const step = pathname.replace(/(.)\/$/, '$1')
  const included = includedServiceIds(catalog)
  const started =
    chosen !== null || Object.keys(state).some((id) => !included.has(id))
  const next =
    step === '/' && started
      ? ({ to: '/scope', label: 'Scope' } as const)
      : step === '/scope'
        ? ({ to: '/review', label: 'Review' } as const)
        : null

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t bg-background px-4 py-3 lg:hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger
          render={
            <Button variant="ghost" className="h-9 flex-1 justify-between" />
          }
        >
          <span className="text-muted-foreground">Total</span>
          <span className="text-lg font-semibold">
            {money(props.breakdown.total)}
          </span>
        </SheetTrigger>
        <SheetContent side="bottom" className="max-h-[85dvh] gap-0">
          <SheetHeader>
            <SheetTitle>Your estimate</SheetTitle>
          </SheetHeader>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pb-4">
            <SummaryBody {...props} onNavigate={() => setOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
      {next && (
        <Button size="lg" nativeButton={false} render={<Link to={next.to} />}>
          {next.label}
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      )}
    </div>
  )
}

export function Summary(props: SummaryProps) {
  return (
    <>
      <aside className="flex flex-col gap-4 lg:sticky lg:top-30 lg:self-start">
        <LocalQuotes />
        <Card className="[--card-spacing:--spacing(5)]">
          <CardHeader>
            <CardTitle>Your estimate</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <SummaryBody {...props} />
          </CardContent>
        </Card>
      </aside>
      <MobileBar {...props} />
    </>
  )
}
