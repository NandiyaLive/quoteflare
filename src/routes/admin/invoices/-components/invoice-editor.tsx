import { useToday } from '@/components/common/date-text'
import { useMemo, useRef, useState } from 'react'
import {
  Link,
  useBlocker,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PlusIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import BackButton from '@/components/common/back-button'
import PageHeader from '@/components/common/page-header'
import { SearchSelect } from '@/components/common/search-select'
import { InvoiceDocument } from '@/components/invoice/invoice-document'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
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
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { callAction, toastFormErrors } from '#/lib/action-errors'
import { bpsToPercent, formatMinor, minorToDecimal } from '#/lib/decimal'
import {
  addDays,
  advanceFor,
  dateSchema,
  emptyInvoiceItem,
  invoiceItemSchema,
  invoiceSchema,
  MAX_INVOICE_ITEMS,
  previewTotals,
  toInvoiceFormValues,
  type InvoiceFormValues,
} from '#/lib/invoices'
import type { InvoiceDetail } from '#/server/invoices'
import type { getInvoiceFormContext } from '#/server/invoices-actions'
import { saveInvoiceAction } from '#/server/invoices-actions'
import { InvoiceActions } from './invoice-actions'
import { ClientDialog } from '../../clients/-components/client-dialog'

type Context = Awaited<ReturnType<typeof getInvoiceFormContext>>

type ItemValues = {
  description: string
  details: string
  quantity: string
  unitPrice: string
  taxable: boolean
}

/** The form state. Every field is a string the inputs edit directly. */
type EditorValues = {
  id?: string
  clientId: string
  issueDate: string
  dueDate: string
  taxRate: string
  discount: string
  advance: string
  notes: string
  paymentLink: string
  displayCurrency: string
  displayRate: string
  items: ItemValues[]
}

const blankItem = (): ItemValues => ({
  description: emptyInvoiceItem.description,
  details: emptyInvoiceItem.details ?? '',
  quantity: emptyInvoiceItem.quantity,
  unitPrice: emptyInvoiceItem.unitPrice,
  taxable: emptyInvoiceItem.taxable ?? true,
})

const toEditorValues = (values: InvoiceFormValues): EditorValues => ({
  ...(values.id ? { id: values.id } : {}),
  clientId: values.clientId,
  issueDate: values.issueDate,
  dueDate: values.dueDate,
  taxRate: values.taxRate,
  discount: values.discount,
  advance: values.advance ?? '',
  notes: values.notes ?? '',
  paymentLink: values.paymentLink ?? '',
  displayCurrency: values.displayCurrency ?? '',
  displayRate: values.displayRate ?? '',
  items: values.items.map((item) => ({
    description: item.description,
    details: item.details ?? '',
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    taxable: item.taxable ?? true,
  })),
})

const initialValues = (
  context: Context,
  invoice: InvoiceDetail | null,
  issueDate: string,
  clientId: string,
): EditorValues => {
  if (invoice) return toEditorValues(toInvoiceFormValues(invoice))
  return {
    clientId: context.clients.some((c) => c.id === clientId) ? clientId : '',
    issueDate,
    dueDate: addDays(issueDate, context.paymentTermDays),
    taxRate: bpsToPercent(context.taxRateBps),
    discount: '0',
    advance: '',
    notes: '',
    paymentLink: '',
    displayCurrency: '',
    displayRate: '',
    items: [blankItem()],
  }
}

const DUE_PRESETS = [
  { label: 'On receipt', days: 0 },
  { label: '7 days', days: 7 },
  { label: '14 days', days: 14 },
  { label: '30 days', days: 30 },
]

const isStarterRow = (items: ItemValues[]) =>
  items.length === 1 &&
  items[0].description === '' &&
  items[0].details === '' &&
  items[0].quantity === '1' &&
  (items[0].unitPrice === '' || items[0].unitPrice === '0')

const valueOf = <T,>(
  result: { success: true; data: T } | { success: false },
) => (result.success ? result.data : null)

/**
 * What the preview draws from the form as it stands. Rows whose quantity or
 * price do not parse yet are left out, as they are from the totals, and a
 * field that does not parse is drawn empty, so the preview never waits for a
 * valid form.
 */
function buildPreview(
  values: EditorValues,
  context: Context,
  clients: Context['clients'],
  invoice: InvoiceDetail | null,
  currency: string,
) {
  const shape = invoiceSchema.shape
  const client = clients.find((c) => c.id === values.clientId)
  const items = values.items.flatMap((item) => {
    const quantity = valueOf(
      invoiceItemSchema.shape.quantity.safeParse(item.quantity),
    )
    const unitPrice = valueOf(
      invoiceItemSchema.shape.unitPrice.safeParse(item.unitPrice),
    )
    return quantity === null || unitPrice === null
      ? []
      : [
          {
            description: item.description.trim(),
            details: item.details,
            quantity,
            unitPrice,
          },
        ]
  })
  const totals = previewTotals(values)
  const displayCurrency = valueOf(
    shape.displayCurrency.safeParse(values.displayCurrency),
  )
  const displayRate = valueOf(shape.displayRate.safeParse(values.displayRate))
  return {
    business: context.business,
    invoice: {
      number: invoice?.invoice.number ?? null,
      status: invoice?.invoice.status ?? 'draft',
      issueDate: valueOf(dateSchema.safeParse(values.issueDate)) ?? '',
      dueDate: valueOf(dateSchema.safeParse(values.dueDate)) ?? '',
      currency,
      display:
        displayCurrency && displayRate
          ? { currency: displayCurrency, rate: displayRate }
          : null,
      taxRateBps: valueOf(shape.taxRate.safeParse(values.taxRate)) ?? 0,
      notes: values.notes,
      paymentLink:
        valueOf(shape.paymentLink.safeParse(values.paymentLink)) ?? '',
      paidOn: null,
    },
    client: {
      name: client?.name ?? '',
      company: client?.company ?? '',
      email: client?.email ?? '',
      address: client?.address ?? '',
    },
    items,
    totals,
    advance: advanceFor(
      totals.total,
      valueOf(shape.advance.safeParse(values.advance)),
      invoice?.invoice.advancePaidAt ?? null,
    ),
  }
}

export function InvoiceEditor({
  context,
  invoice,
  initialClientId = '',
}: {
  context: Context
  invoice: InvoiceDetail | null
  /** Picked on a new invoice, when that client is active. */
  initialClientId?: string
}) {
  const router = useRouter()
  const navigate = useNavigate()
  const today = useToday()
  const [values, setValues] = useState(() =>
    initialValues(context, invoice, today, initialClientId),
  )
  // What was last saved, so a save clears the unsaved-changes prompt.
  const [baseline, setBaseline] = useState(values)
  const [busy, setBusy] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [tab, setTab] = useState('edit')
  const [addingClient, setAddingClient] = useState(false)
  const left = useRef(false)
  const currency = invoice?.invoice.currency ?? context.currency
  const money = (minor: number) => formatMinor(minor, currency)

  // An archived client stays selectable on the draft that already uses it.
  const clients = useMemo(
    () =>
      invoice && !context.clients.some((c) => c.id === invoice.client.id)
        ? [...context.clients, invoice.client]
        : context.clients,
    [context.clients, invoice],
  )

  const dirty = JSON.stringify(values) !== JSON.stringify(baseline)
  const blocker = useBlocker({
    // A save sets `left` just before it navigates, so it is not stopped.
    shouldBlockFn: () => dirty && !left.current,
    enableBeforeUnload: () => dirty && !left.current,
    withResolver: true,
  })

  const change = (update: (current: EditorValues) => EditorValues) => {
    setServerErrors({})
    setValues(update)
  }

  const set = <K extends keyof EditorValues>(key: K, value: EditorValues[K]) =>
    change((current) => ({ ...current, [key]: value }))

  const updateItem = (index: number, patch: Partial<ItemValues>) =>
    change((current) => ({
      ...current,
      items: current.items.map((item, i) =>
        i === index ? { ...item, ...patch } : item,
      ),
    }))

  const moveItem = (index: number, by: -1 | 1) =>
    change((current) => {
      const target = index + by
      if (target < 0 || target >= current.items.length) return current
      const items = [...current.items]
      ;[items[index], items[target]] = [items[target], items[index]]
      return { ...current, items }
    })

  const addItem = (item: ItemValues) =>
    change((current) => ({
      ...current,
      // Replace the untouched starter row instead of leaving it blank.
      items: isStarterRow(current.items) ? [item] : [...current.items, item],
    }))

  const parsed = useMemo(() => invoiceSchema.safeParse(values), [values])
  const preview = useMemo(
    () => buildPreview(values, context, clients, invoice, currency),
    [values, context, clients, invoice, currency],
  )

  const errors: Record<string, string> = {}
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors[issue.path.join('.')] ??= issue.message
    }
  }
  const fieldError = (key: string) =>
    serverErrors[key] ?? (showErrors ? errors[key] : undefined)
  const firstError = parsed.success
    ? (serverErrors.form ?? null)
    : parsed.error.issues[0].message

  const save = async () => {
    if (!parsed.success) {
      setShowErrors(true)
      toast.error(firstError ?? 'Check the highlighted fields.')
      return
    }
    setBusy(true)
    try {
      const result = await callAction(
        () => saveInvoiceAction({ data: values }),
        'Could not save the invoice. Try again.',
      )
      if (!result) return
      if (!result.ok) {
        setServerErrors(result.errors)
        toastFormErrors(result.errors)
        return
      }
      if (invoice) {
        setBaseline(values)
        toast.success('Invoice saved.')
        await router.invalidate()
        return
      }
      left.current = true
      try {
        await navigate({
          to: '/admin/invoices/$invoiceId',
          params: { invoiceId: result.id },
        })
      } finally {
        left.current = false
      }
    } finally {
      setBusy(false)
    }
  }

  const errorOf = (key: string) => {
    const message = fieldError(key)
    return message ? <FieldError errors={[{ message }]} /> : null
  }

  const text = (
    key:
      | 'issueDate'
      | 'dueDate'
      | 'taxRate'
      | 'discount'
      | 'advance'
      | 'displayRate'
      | 'paymentLink',
    label: string,
    props: React.ComponentProps<typeof Input> = {},
    description?: React.ReactNode,
  ) => (
    <Field data-invalid={Boolean(fieldError(key))}>
      <FieldLabel htmlFor={`invoice-${key}`}>{label}</FieldLabel>
      <Input
        id={`invoice-${key}`}
        name={key}
        value={values[key]}
        aria-invalid={Boolean(fieldError(key))}
        onChange={(e) => set(key, e.target.value)}
        {...props}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {errorOf(key)}
    </Field>
  )

  const atLimit = values.items.length >= MAX_INVOICE_ITEMS

  const form = (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Client</CardTitle>
        </CardHeader>
        <CardContent>
          <Field data-invalid={Boolean(fieldError('clientId'))}>
            <FieldLabel htmlFor="invoice-clientId">Client</FieldLabel>
            <SearchSelect
              id="invoice-clientId"
              value={values.clientId || null}
              invalid={Boolean(fieldError('clientId'))}
              placeholder="Choose a client"
              emptyText="No clients found."
              options={clients.map((c) => ({
                value: c.id,
                label: c.company ? `${c.name} (${c.company})` : c.name,
              }))}
              onValueChange={(id) => set('clientId', id)}
              action={{
                label: 'New client',
                onSelect: () => setAddingClient(true),
              }}
            />
            {errorOf('clientId')}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Dates and currency</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {text('issueDate', 'Issue date', { type: 'date' })}
          {text('dueDate', 'Due date', { type: 'date' })}
          <ButtonGroup
            aria-label="Due date from the issue date"
            className="sm:col-span-2"
          >
            {DUE_PRESETS.map(({ label, days }) => {
              const issued = dateSchema.safeParse(values.issueDate).success
              const date = issued ? addDays(values.issueDate, days) : ''
              return (
                <Button
                  key={days}
                  type="button"
                  size="sm"
                  variant={values.dueDate === date ? 'secondary' : 'outline'}
                  aria-pressed={values.dueDate === date}
                  disabled={!issued}
                  onClick={() => set('dueDate', date)}
                >
                  {label}
                </Button>
              )
            })}
          </ButtonGroup>
          <Field
            data-invalid={Boolean(fieldError('displayCurrency'))}
            className={cn(!values.displayCurrency && 'sm:col-span-2')}
          >
            <FieldLabel htmlFor="invoice-display-currency">
              Show amounts in
            </FieldLabel>
            <SearchSelect
              id="invoice-display-currency"
              value={values.displayCurrency || currency}
              invalid={Boolean(fieldError('displayCurrency'))}
              placeholder="Choose a currency"
              options={[currency, ...context.approvedCurrencies].map(
                (code) => ({ value: code, label: code }),
              )}
              onValueChange={(code) => {
                const converted = code !== currency
                change((current) => ({
                  ...current,
                  displayCurrency: converted ? code : '',
                  displayRate:
                    converted && context.rates[code]
                      ? String(context.rates[code])
                      : '',
                }))
              }}
            />
            <FieldDescription>
              The invoice stays in {currency}. The client also sees amounts in
              this currency.
            </FieldDescription>
            {errorOf('displayCurrency')}
          </Field>
          {values.displayCurrency &&
            text(
              'displayRate',
              `Rate (1 ${currency} in ${values.displayCurrency})`,
              { inputMode: 'decimal' },
            )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Items</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {values.items.map((item, index) => {
            const quantity = invoiceItemSchema.shape.quantity.safeParse(
              item.quantity,
            )
            const price = invoiceItemSchema.shape.unitPrice.safeParse(
              item.unitPrice,
            )
            return (
              <div
                key={index}
                data-testid="invoice-line"
                className="grid grid-cols-2 items-start gap-3 rounded-lg border p-3"
              >
                <Field
                  className="col-span-full"
                  data-invalid={Boolean(
                    fieldError(`items.${index}.description`),
                  )}
                >
                  <FieldLabel htmlFor={`invoice-item-${index}-description`}>
                    Name
                  </FieldLabel>
                  <Input
                    id={`invoice-item-${index}-description`}
                    value={item.description}
                    aria-invalid={Boolean(
                      fieldError(`items.${index}.description`),
                    )}
                    onChange={(e) =>
                      updateItem(index, { description: e.target.value })
                    }
                  />
                  {errorOf(`items.${index}.description`)}
                </Field>
                <Field
                  className="col-span-full"
                  data-invalid={Boolean(fieldError(`items.${index}.details`))}
                >
                  <FieldLabel htmlFor={`invoice-item-${index}-details`}>
                    Details
                  </FieldLabel>
                  <Textarea
                    id={`invoice-item-${index}-details`}
                    rows={2}
                    value={item.details}
                    aria-invalid={Boolean(fieldError(`items.${index}.details`))}
                    onChange={(e) =>
                      updateItem(index, { details: e.target.value })
                    }
                  />
                  {errorOf(`items.${index}.details`)}
                </Field>
                {(
                  [
                    ['quantity', 'Qty', 'numeric'],
                    ['unitPrice', 'Unit price', 'decimal'],
                  ] as const
                ).map(([key, label, inputMode]) => (
                  <Field
                    key={key}
                    data-invalid={Boolean(fieldError(`items.${index}.${key}`))}
                  >
                    <FieldLabel htmlFor={`invoice-item-${index}-${key}`}>
                      {label}
                    </FieldLabel>
                    <Input
                      id={`invoice-item-${index}-${key}`}
                      inputMode={inputMode}
                      value={item[key]}
                      aria-invalid={Boolean(
                        fieldError(`items.${index}.${key}`),
                      )}
                      onChange={(e) =>
                        updateItem(index, { [key]: e.target.value })
                      }
                    />
                    {errorOf(`items.${index}.${key}`)}
                  </Field>
                ))}
                <div className="col-span-full flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={item.taxable}
                        onCheckedChange={(checked) =>
                          updateItem(index, { taxable: checked === true })
                        }
                      />
                      Taxable
                    </label>
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {quantity.success && price.success
                        ? money(quantity.data * price.data)
                        : '-'}
                    </span>
                  </div>
                  <ButtonGroup>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Move item ${index + 1} up`}
                      disabled={index === 0}
                      onClick={() => moveItem(index, -1)}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Move item ${index + 1} down`}
                      disabled={index === values.items.length - 1}
                      onClick={() => moveItem(index, 1)}
                    >
                      <ArrowDownIcon />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Remove item ${index + 1}`}
                      disabled={values.items.length === 1}
                      onClick={() =>
                        change((current) => ({
                          ...current,
                          items: current.items.filter((_, i) => i !== index),
                        }))
                      }
                    >
                      <Trash2Icon />
                    </Button>
                  </ButtonGroup>
                </div>
              </div>
            )
          })}
          {errorOf('items')}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={atLimit}
              onClick={() => addItem(blankItem())}
            >
              <PlusIcon data-icon="inline-start" />
              Add item
            </Button>
            <SearchSelect
              aria-label="Add from a service"
              value={null}
              disabled={atLimit || context.services.length === 0}
              placeholder="Add from a service"
              emptyText="No services found."
              contentClassName="min-w-72"
              options={context.services.map((s) => ({
                value: s.id,
                label: `${s.name} (${money(s.unitPrice)})`,
              }))}
              onValueChange={(serviceId) => {
                const service = context.services.find((s) => s.id === serviceId)
                if (!service) return
                // The invoice keeps its own copy, so later service edits do not reach it.
                addItem({
                  description: service.name,
                  details: service.description,
                  quantity: String(service.minQuantity),
                  unitPrice: minorToDecimal(service.unitPrice),
                  taxable: service.taxable,
                })
              }}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Discount and tax</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {text('discount', `Discount (${currency})`, {
            inputMode: 'decimal',
          })}
          {text('taxRate', 'Tax rate (%)', { inputMode: 'decimal' })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Advance</CardTitle>
        </CardHeader>
        <CardContent>
          {text(
            'advance',
            'Advance (%) (optional)',
            { inputMode: 'decimal', placeholder: 'No advance' },
            'The share of the total the client pays before work starts.',
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Payment link</CardTitle>
        </CardHeader>
        <CardContent>
          {text('paymentLink', 'Payment link (optional)', {
            type: 'url',
            inputMode: 'url',
            maxLength: 2000,
            placeholder: 'https:// PayHere, Stripe or Payoneer link',
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Notes</CardTitle>
        </CardHeader>
        <CardContent>
          <Field data-invalid={Boolean(fieldError('notes'))}>
            <FieldLabel htmlFor="invoice-notes">Notes (optional)</FieldLabel>
            <Textarea
              id="invoice-notes"
              rows={3}
              maxLength={2000}
              placeholder="Shown on the invoice below how to pay"
              value={values.notes}
              aria-invalid={Boolean(fieldError('notes'))}
              onChange={(e) => set('notes', e.target.value)}
            />
            {errorOf('notes')}
          </Field>
        </CardContent>
      </Card>
    </div>
  )

  const previewPane = (
    <div className="flex flex-col gap-3">
      {/* Not on an untouched form, where every empty field is expected. */}
      {firstError && (showErrors || dirty) && (
        <Alert variant="destructive" data-testid="invoice-preview-invalid">
          <TriangleAlertIcon />
          <AlertDescription>Not ready to save. {firstError}</AlertDescription>
        </Alert>
      )}
      <div
        data-testid="invoice-preview"
        className="overflow-x-auto sm:rounded-lg sm:bg-muted sm:p-6"
      >
        <InvoiceDocument {...preview} />
      </div>
    </div>
  )

  return (
    <>
      <PageHeader
        back={
          <BackButton link={<Link to="/admin/invoices" />}>
            Back to invoices
          </BackButton>
        }
        title={invoice ? invoice.invoice.number : 'New invoice'}
        description={
          invoice
            ? 'Draft invoice. Changes apply when you save.'
            : 'The invoice number is assigned when you first save.'
        }
      >
        {/* A draft has one primary button: Save until saved, then Send. */}
        <Button
          variant={invoice && !dirty ? 'outline' : 'default'}
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? 'Saving...' : 'Save invoice'}
        </Button>
        {invoice && (
          <InvoiceActions
            invoiceId={invoice.invoice.id}
            number={invoice.invoice.number}
            status={invoice.invoice.status}
            issueDate={invoice.invoice.issueDate}
            unsaved={dirty}
          />
        )}
      </PageHeader>
      {/* One copy of each pane. Below lg the tabs choose which one shows. */}
      <Tabs value={tab} onValueChange={setTab} className="lg:hidden">
        <TabsList>
          <TabsTrigger value="edit">Edit</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className={cn(tab !== 'edit' && 'hidden lg:block')}>{form}</div>
        {/* Focusable, so a keyboard can scroll it. */}
        <div
          role="region"
          aria-label="Preview"
          tabIndex={0}
          className={cn(
            'lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto',
            tab !== 'preview' && 'hidden lg:block',
          )}
        >
          {previewPane}
        </div>
      </div>

      <ClientDialog
        open={addingClient}
        client={null}
        onSaved={(id) => set('clientId', id)}
        onClose={() => setAddingClient(false)}
      />

      <Dialog
        open={blocker.status === 'blocked'}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.()
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave without saving?</DialogTitle>
            <DialogDescription>
              Your changes to this invoice are not saved yet.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => blocker.reset?.()}>
              Keep editing
            </Button>
            <Button variant="destructive" onClick={() => blocker.proceed?.()}>
              Leave
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
