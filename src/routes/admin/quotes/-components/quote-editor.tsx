import { useMemo, useRef, useState } from 'react'
import { useBlocker } from '@tanstack/react-router'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PlusIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import PageHeader from '@/components/common/page-header'
import { SearchSelect } from '@/components/common/search-select'
import { QuoteDocument } from '@/components/quote/quote-document'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { callAction } from '#/lib/action-errors'
import type { DisplayCurrency } from '#/lib/currencies'
import { minorToDecimal } from '#/lib/decimal'
import { addDays } from '#/lib/invoices'
import { localToday } from '#/lib/leads'
import { useTimeZone } from '@/components/common/date-text'
import {
  buildQuoteBreakdown,
  MAX_QUOTE_ITEMS,
  quoteDocumentSchema,
  quoteSections,
  type QuoteItemValues,
  type QuoteSectionKey,
  type QuoteSections,
} from '#/lib/quotes'
import { BILLING_LABELS, BILLINGS } from '#/lib/services'
import type { QuoteEditorContext } from '#/server/quotes'

export type QuoteEditorValues = {
  name: string
  email: string
  company: string
  projectTitle: string
  projectSubtitle: string
  intro: string
  terms: string
  sections: QuoteSections
  items: QuoteItemValues[]
  discount: string
  adminNote: string
  validUntil: string
}

export type QuoteSaveResult =
  { ok: true; id: string } | { ok: false; error: string }

/** What the preview needs about a stored quote. A new quote has none of it. */
export type QuoteEditorQuote = {
  number: string | null
  sentAt: string | null
  validUntil: string | null
  validUntilFixed: boolean
  taxRateBps: number
  currency: string
  display: DisplayCurrency | null
}

const SECTION_LABELS: Record<QuoteSectionKey, string> = {
  logo: 'Logo',
  businessEmail: 'Business email',
  businessPhone: 'Business phone',
  businessAddress: 'Business address',
  clientCompany: 'Client company',
  clientEmail: 'Client email',
  project: 'Project title and subtitle',
  date: 'Date',
  validUntil: 'Valid until',
  intro: 'Intro paragraph',
  itemDetails: 'Item details',
  tax: 'Tax line',
  optionalExtras: 'Optional extras',
  terms: 'Terms',
  signature: 'Signature block',
}

const SECTION_KEYS = Object.keys(SECTION_LABELS) as QuoteSectionKey[]

export const emptyQuoteItem = (): QuoteItemValues => ({
  name: '',
  details: '',
  quantity: '1',
  unitPrice: '0',
  taxable: true,
  billing: 'one_time',
  optional: false,
})

export const newQuoteValues = (
  context: Pick<QuoteEditorContext, 'defaultTerms'>,
  client?: { name: string; email: string; company: string },
): QuoteEditorValues => ({
  name: client?.name ?? '',
  email: client?.email ?? '',
  company: client?.company ?? '',
  projectTitle: '',
  projectSubtitle: '',
  intro: '',
  terms: context.defaultTerms,
  sections: quoteSections(null),
  items: [emptyQuoteItem()],
  discount: '0',
  adminNote: '',
  validUntil: '',
})

const isStarterRow = (items: QuoteItemValues[]) =>
  items.length === 1 &&
  items[0].name === '' &&
  items[0].unitPrice === '0' &&
  items[0].details === ''

export function QuoteEditor({
  context,
  initial,
  quote,
  clientId: initialClientId = null,
  header,
  submitLabel,
  savedMessage,
  onSave,
  onSaved,
}: {
  context: QuoteEditorContext
  initial: QuoteEditorValues
  quote: QuoteEditorQuote | null
  clientId?: string | null
  header: {
    back: React.ReactNode
    title: string
    description: React.ReactNode
  }
  submitLabel: string
  savedMessage: string
  /** Saves the form values. The server validates them again. */
  onSave: (values: QuoteEditorValues) => Promise<QuoteSaveResult | undefined>
  onSaved: (id: string) => Promise<void> | void
}) {
  const { business, currency: baseCurrency } = context
  const [values, setValues] = useState(initial)
  const [clientId, setClientId] = useState<string | null>(initialClientId)
  const [busy, setBusy] = useState(false)
  const left = useRef(false)
  const [showErrors, setShowErrors] = useState(false)
  const [tab, setTab] = useState('edit')
  // The last preview that built, so a half-typed price does not blank the page.
  const [lastPreview, setLastPreview] = useState<ReturnType<
    typeof buildPreview
  > | null>(null)

  const dirty = JSON.stringify(values) !== JSON.stringify(initial)
  const blocker = useBlocker({
    // A save sets `left` just before it navigates, so it is not stopped.
    shouldBlockFn: () => dirty && !left.current,
    enableBeforeUnload: () => dirty && !left.current,
    withResolver: true,
  })

  const set = <K extends keyof QuoteEditorValues>(
    key: K,
    value: QuoteEditorValues[K],
  ) => setValues((current) => ({ ...current, [key]: value }))

  const updateItem = (index: number, patch: Partial<QuoteItemValues>) =>
    setValues((current) => ({
      ...current,
      items: current.items.map((item, i) =>
        i === index ? { ...item, ...patch } : item,
      ),
    }))

  const moveItem = (index: number, by: -1 | 1) =>
    setValues((current) => {
      const target = index + by
      if (target < 0 || target >= current.items.length) return current
      const items = [...current.items]
      ;[items[index], items[target]] = [items[target], items[index]]
      return { ...current, items }
    })

  const addItem = (item: QuoteItemValues) =>
    setValues((current) => ({
      ...current,
      // Replace the untouched starter row instead of leaving it blank.
      items: isStarterRow(current.items) ? [item] : [...current.items, item],
    }))

  const pickClient = (id: string) => {
    const client = context.clients.find((c) => c.id === id)
    if (!client) return
    setClientId(id)
    setValues((current) => ({
      ...current,
      name: client.name,
      email: client.email,
      company: client.company ?? '',
    }))
  }

  const taxRateBps = quote?.taxRateBps ?? context.taxRateBps
  const parsed = useMemo(() => quoteDocumentSchema.safeParse(values), [values])
  const preview = useMemo(
    () => (parsed.success ? buildPreview(parsed.data, taxRateBps) : null),
    [parsed, taxRateBps],
  )
  if (preview && preview !== lastPreview) setLastPreview(preview)
  const shown = preview ?? lastPreview

  const errors: Record<string, string> = {}
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors[issue.path.join('.')] ??= issue.message
    }
  }
  const fieldError = (key: string) => (showErrors ? errors[key] : undefined)
  const firstError = parsed.success ? null : parsed.error.issues[0].message

  const save = async () => {
    if (!parsed.success) {
      setShowErrors(true)
      toast.error(firstError ?? 'Check the highlighted fields.')
      return
    }
    setBusy(true)
    try {
      const result = await callAction(
        () => onSave(values),
        'Could not save the quote. Try again.',
      )
      if (!result) return
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success(savedMessage)
      left.current = true
      try {
        await onSaved(result.id)
      } finally {
        left.current = false
      }
    } finally {
      setBusy(false)
    }
  }

  const timeZone = useTimeZone()
  const datedOn = localToday(
    quote?.sentAt ? new Date(quote.sentAt) : new Date(),
    timeZone,
  )
  // A cleared date is counted again, so only a counted one is carried over.
  const validUntil =
    values.validUntil ||
    (quote && !quote.validUntilFixed && quote.validUntil) ||
    addDays(datedOn, context.quoteValidityDays)
  const today = localToday(new Date(), timeZone)

  const text = (
    key: 'name' | 'email' | 'company' | 'projectTitle' | 'projectSubtitle',
    label: string,
    props: React.ComponentProps<typeof Input> = {},
    description?: string,
  ) => (
    <Field data-invalid={Boolean(fieldError(key))}>
      <FieldLabel htmlFor={`quote-${key}`}>{label}</FieldLabel>
      <Input
        id={`quote-${key}`}
        value={values[key]}
        aria-invalid={Boolean(fieldError(key))}
        onChange={(e) => set(key, e.target.value)}
        {...props}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {fieldError(key) && (
        <FieldError errors={[{ message: fieldError(key) }]} />
      )}
    </Field>
  )

  const area = (
    key: 'intro' | 'terms' | 'adminNote',
    label: string,
    rows: number,
    placeholder?: string,
    description?: string,
  ) => (
    <Field data-invalid={Boolean(fieldError(key))}>
      <FieldLabel htmlFor={`quote-${key}`}>{label}</FieldLabel>
      <Textarea
        id={`quote-${key}`}
        rows={rows}
        placeholder={placeholder}
        value={values[key]}
        aria-invalid={Boolean(fieldError(key))}
        onChange={(e) => set(key, e.target.value)}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {fieldError(key) && (
        <FieldError errors={[{ message: fieldError(key) }]} />
      )}
    </Field>
  )

  const form = (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Client</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="quote-client">
              Existing client (optional)
            </FieldLabel>
            <SearchSelect
              id="quote-client"
              value={clientId}
              placeholder="Choose a client to fill in the details"
              emptyText="No clients found."
              options={context.clients.map((c) => ({
                value: c.id,
                label: c.company ? `${c.name} (${c.company})` : c.name,
              }))}
              onValueChange={pickClient}
            />
          </Field>
          {text('name', 'Name')}
          {text('company', 'Company')}
          <div className="sm:col-span-2">
            {text('email', 'Email', { type: 'email' })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Project</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {text(
            'projectTitle',
            'Title',
            {},
            'The heading of the quote, such as "Restaurant website".',
          )}
          {text(
            'projectSubtitle',
            'Subtitle',
            {},
            'A line under the title, such as the site address.',
          )}
          <Field
            className="sm:col-span-2"
            data-invalid={Boolean(fieldError('validUntil'))}
          >
            <FieldLabel htmlFor="quote-valid-until">Valid until</FieldLabel>
            <Input
              id="quote-valid-until"
              type="date"
              min={today}
              value={values.validUntil}
              aria-invalid={Boolean(fieldError('validUntil'))}
              onChange={(e) => set('validUntil', e.target.value)}
            />
            <FieldDescription>
              Leave empty to count {context.quoteValidityDays} days from the day
              you send it.
            </FieldDescription>
            {fieldError('validUntil') && (
              <FieldError errors={[{ message: fieldError('validUntil') }]} />
            )}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Intro</CardTitle>
        </CardHeader>
        <CardContent>
          {area('intro', 'Paragraph above the cost table', 4)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Items</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {values.items.map((item, index) => (
            <div
              key={index}
              data-testid="quote-line"
              className="grid grid-cols-2 items-start gap-3 rounded-lg border p-3"
            >
              <Field
                className="col-span-full"
                data-invalid={Boolean(fieldError(`items.${index}.name`))}
              >
                <FieldLabel htmlFor={`quote-item-${index}-name`}>
                  Name
                </FieldLabel>
                <Input
                  id={`quote-item-${index}-name`}
                  value={item.name}
                  aria-invalid={Boolean(fieldError(`items.${index}.name`))}
                  onChange={(e) => updateItem(index, { name: e.target.value })}
                />
                {fieldError(`items.${index}.name`) && (
                  <FieldError
                    errors={[{ message: fieldError(`items.${index}.name`) }]}
                  />
                )}
              </Field>
              <Field
                className="col-span-full"
                data-invalid={Boolean(fieldError(`items.${index}.details`))}
              >
                <FieldLabel htmlFor={`quote-item-${index}-details`}>
                  Details
                </FieldLabel>
                <Textarea
                  id={`quote-item-${index}-details`}
                  rows={2}
                  value={item.details}
                  aria-invalid={Boolean(fieldError(`items.${index}.details`))}
                  onChange={(e) =>
                    updateItem(index, { details: e.target.value })
                  }
                />
                {fieldError(`items.${index}.details`) && (
                  <FieldError
                    errors={[{ message: fieldError(`items.${index}.details`) }]}
                  />
                )}
              </Field>
              {(
                [
                  ['quantity', 'Qty', 'numeric'],
                  ['unitPrice', 'Unit price', 'decimal'],
                ] as const
              ).map(([key, label, inputMode]) => {
                const error = fieldError(`items.${index}.${key}`)
                return (
                  <Field key={key} data-invalid={Boolean(error)}>
                    <FieldLabel htmlFor={`quote-item-${index}-${key}`}>
                      {label}
                    </FieldLabel>
                    <Input
                      id={`quote-item-${index}-${key}`}
                      inputMode={inputMode}
                      value={item[key]}
                      aria-invalid={Boolean(error)}
                      onChange={(e) =>
                        updateItem(index, { [key]: e.target.value })
                      }
                    />
                    {error && <FieldError errors={[{ message: error }]} />}
                  </Field>
                )
              })}
              <Field className="col-span-full sm:col-span-1">
                <FieldLabel htmlFor={`quote-item-${index}-billing`}>
                  Billing
                </FieldLabel>
                <Select
                  value={item.billing}
                  onValueChange={(billing) =>
                    billing &&
                    updateItem(index, {
                      billing: billing as QuoteItemValues['billing'],
                    })
                  }
                >
                  <SelectTrigger
                    id={`quote-item-${index}-billing`}
                    className="w-full"
                  >
                    <SelectValue>{BILLING_LABELS[item.billing]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {BILLINGS.map((billing) => (
                      <SelectItem key={billing} value={billing}>
                        {BILLING_LABELS[billing]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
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
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={item.optional}
                      onCheckedChange={(checked) =>
                        updateItem(index, { optional: checked === true })
                      }
                    />
                    Optional
                  </label>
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
                      setValues((current) => ({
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
          ))}
          {fieldError('items') && (
            <FieldError errors={[{ message: fieldError('items') }]} />
          )}
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={values.items.length >= MAX_QUOTE_ITEMS}
              onClick={() => addItem(emptyQuoteItem())}
            >
              <PlusIcon data-icon="inline-start" />
              Add item
            </Button>
            <SearchSelect
              aria-label="Add from a service"
              value={null}
              disabled={
                values.items.length >= MAX_QUOTE_ITEMS ||
                context.services.length === 0
              }
              placeholder="Add from a service"
              emptyText="No services found."
              contentClassName="min-w-72"
              options={context.services.map((s) => ({
                value: s.id,
                label: s.name,
              }))}
              onValueChange={(serviceId) => {
                const service = context.services.find((s) => s.id === serviceId)
                if (!service) return
                // The quote keeps its own copy, so later service edits do not reach it.
                addItem({
                  name: service.name,
                  details: service.description,
                  quantity: String(service.minQuantity),
                  unitPrice: minorToDecimal(service.unitPrice),
                  taxable: service.taxable,
                  billing: service.billing,
                  optional: false,
                })
              }}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Discount</CardTitle>
        </CardHeader>
        <CardContent>
          <Field data-invalid={Boolean(fieldError('discount'))}>
            <FieldLabel htmlFor="quote-discount">
              Discount ({quote?.currency ?? baseCurrency})
            </FieldLabel>
            <Input
              id="quote-discount"
              inputMode="decimal"
              value={values.discount}
              aria-invalid={Boolean(fieldError('discount'))}
              onChange={(e) => set('discount', e.target.value)}
            />
            {fieldError('discount') && (
              <FieldError errors={[{ message: fieldError('discount') }]} />
            )}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Terms</CardTitle>
        </CardHeader>
        <CardContent>{area('terms', 'One term per line', 5)}</CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Show on quote</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {SECTION_KEYS.map((key) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={values.sections[key]}
                onCheckedChange={(checked) =>
                  set('sections', {
                    ...values.sections,
                    [key]: checked === true,
                  })
                }
              />
              {SECTION_LABELS[key]}
            </label>
          ))}
          <p className="text-sm text-muted-foreground sm:col-span-2">
            A part with nothing to show stays hidden, whatever its setting.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Internal note</CardTitle>
        </CardHeader>
        <CardContent>
          {area(
            'adminNote',
            'Internal note',
            4,
            undefined,
            'Only you see this',
          )}
        </CardContent>
      </Card>
    </div>
  )

  const previewPane = (
    <div className="flex flex-col gap-3">
      {firstError && (
        <Alert variant="destructive" data-testid="quote-preview-invalid">
          <TriangleAlertIcon />
          <AlertDescription>
            {shown
              ? `The preview shows your last valid version. ${firstError}`
              : firstError}
          </AlertDescription>
        </Alert>
      )}
      {shown && (
        <div
          data-testid="quote-preview"
          className="overflow-x-auto sm:rounded-lg sm:bg-muted sm:p-6"
        >
          <QuoteDocument
            business={business}
            quote={{
              number: quote?.number ?? null,
              clientName: values.name.trim(),
              clientEmail: values.email.trim(),
              clientCompany: values.company.trim(),
              projectTitle: values.projectTitle.trim(),
              projectSubtitle: values.projectSubtitle.trim(),
              intro: values.intro.trim(),
              terms: values.terms.trim(),
              date: datedOn,
              validUntil,
              taxRateBps,
              currency: quote?.currency ?? baseCurrency,
              display: quote?.display ?? null,
            }}
            sections={values.sections}
            breakdown={shown}
          />
        </div>
      )}
    </div>
  )

  return (
    <>
      <PageHeader
        back={header.back}
        title={header.title}
        description={header.description}
      >
        <Button disabled={busy} onClick={() => void save()}>
          {submitLabel}
        </Button>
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
              Your changes to this quote are not saved yet.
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

function buildPreview(
  data: ReturnType<typeof quoteDocumentSchema.parse>,
  taxRateBps: number,
) {
  // Ids must be unique per line (they are React keys) and stable across renders.
  let n = 0
  return buildQuoteBreakdown(
    data.items,
    data.discount,
    taxRateBps,
    () => `preview-${n++}`,
  )
}
