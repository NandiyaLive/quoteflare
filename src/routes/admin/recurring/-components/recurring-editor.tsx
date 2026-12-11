import { useToday } from '@/components/common/date-text'
import { useState } from 'react'
import { useForm } from '@tanstack/react-form'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { PlusIcon, Trash2Icon } from 'lucide-react'
import BackButton from '@/components/common/back-button'
import PageHeader from '@/components/common/page-header'
import { SearchSelect } from '@/components/common/search-select'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Field,
  FieldContent,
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
import { dateSchema, emptyInvoiceItem, previewTotals } from '#/lib/invoices'
import { bpsToPercent, formatMinor, minorToDecimal } from '#/lib/decimal'
import { formatDay } from '#/lib/format'
import {
  MAX_RECURRING_ITEMS,
  RECURRING_INTERVAL_LABELS,
  recurringSchema,
  upcomingRuns,
  type RecurringFormValues,
} from '#/lib/recurring'
import { recurringIntervals } from '#/db/schema'
import type { QuoteSchedulePrefill } from '#/server/quotes'
import {
  getRecurringFormContext,
  saveScheduleAction,
} from '#/server/recurring-actions'
import { toast } from 'sonner'
import { callAction, toastFormErrors } from '#/lib/action-errors'
import { cn } from '@/lib/utils'

type Context = Awaited<ReturnType<typeof getRecurringFormContext>>

type Ends = 'never' | 'date' | 'runs' | 'both'

const ENDS_LABELS: Record<Ends, string> = {
  never: 'Never',
  date: 'On a date',
  runs: 'After a number of runs',
  both: 'On a date or after a number of runs',
}

const ENDS_ON_DATE: Ends[] = ['date', 'both']
const ENDS_AFTER_RUNS: Ends[] = ['runs', 'both']

const endsOf = ({ endDate, maxRuns }: RecurringFormValues): Ends =>
  endDate && maxRuns ? 'both' : endDate ? 'date' : maxRuns ? 'runs' : 'never'

/** The one empty line a new schedule opens with. */
const isStarterRow = (items: RecurringFormValues['items']) =>
  items.length === 1 &&
  items[0].description === '' &&
  items[0].quantity === '1' &&
  (items[0].unitPrice === '' || items[0].unitPrice === '0')

export function RecurringEditor({
  context,
  schedule,
  prefill = null,
  progress = { active: true, runCount: 0 },
}: {
  context: Context
  schedule: RecurringFormValues | null
  prefill?: QuoteSchedulePrefill | null
  /** Where a saved schedule has got to, for the preview of its next runs. */
  progress?: { active: boolean; runCount: number }
}) {
  const router = useRouter()
  const navigate = useNavigate()
  const today = useToday()
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})

  const initial: RecurringFormValues = {
    endDate: '',
    maxRuns: '',
    ...(schedule ??
      prefill?.values ?? {
        clientId: '',
        interval: 'monthly',
        nextRunDate: today,
        autoSend: false,
        items: [{ ...emptyInvoiceItem }],
      }),
  }
  // Which end fields show. "both" can only come from a saved schedule that
  // has a date and a limit, which MCP allows.
  const [ends, setEnds] = useState<Ends>(() => endsOf(initial))
  const savedBoth = endsOf(initial) === 'both'

  /** The end field the chosen "Ends" needs and does not have. */
  const missingEnd = (value: RecurringFormValues) => {
    const missing: Record<string, string> = {}
    if (ENDS_ON_DATE.includes(ends) && !value.endDate) {
      missing.endDate = 'Choose the end date'
    }
    if (ENDS_AFTER_RUNS.includes(ends) && !value.maxRuns?.trim()) {
      missing.maxRuns = 'Enter the number of runs'
    }
    return missing
  }

  const form = useForm({
    defaultValues: initial,
    validators: { onSubmit: recurringSchema },
    // Shown beside the schema's errors, not only once those are fixed.
    onSubmitInvalid: ({ value }) => setServerErrors(missingEnd(value)),
    onSubmit: async ({ value }) => {
      const missing = missingEnd(value)
      setServerErrors(missing)
      if (Object.keys(missing).length > 0) {
        toastFormErrors(missing)
        return
      }
      const result = await callAction(
        () =>
          saveScheduleAction({
            data:
              prefill && !value.clientId
                ? { ...value, quoteId: prefill.quoteId }
                : value,
          }),
        'Could not save the schedule. Try again.',
      )
      if (!result) return
      if (!result.ok) {
        setServerErrors(result.errors)
        toastFormErrors(result.errors)
        return
      }
      if (schedule) {
        toast.success('Schedule saved.')
        await router.invalidate()
        return
      }
      await navigate({ to: '/admin/recurring' })
    },
  })

  const withServerError = (
    key: string,
    errors: Array<{ message?: string } | undefined>,
  ) =>
    serverErrors[key] ? [...errors, { message: serverErrors[key] }] : errors

  const clients = context.clients
  const money = (minor: number) => formatMinor(minor, context.currency)

  const changeEnds = (next: Ends) => {
    setEnds(next)
    setServerErrors({})
    // A hidden field is never saved.
    if (!ENDS_ON_DATE.includes(next)) form.setFieldValue('endDate', '')
    if (!ENDS_AFTER_RUNS.includes(next)) form.setFieldValue('maxRuns', '')
  }

  /** A date or whole number field of how the schedule ends. */
  const endField = (
    name: 'endDate' | 'maxRuns',
    label: string,
    props: React.ComponentProps<typeof Input>,
  ) => (
    <form.Field name={name}>
      {(field) => {
        const errors = withServerError(name, field.state.meta.errors)
        const invalid = errors.length > 0
        return (
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor={`recurring-${name}`}>{label}</FieldLabel>
            <Input
              id={`recurring-${name}`}
              value={field.state.value}
              aria-invalid={invalid}
              onBlur={field.handleBlur}
              onChange={(e) => {
                setServerErrors({})
                field.handleChange(e.target.value)
              }}
              {...props}
            />
            {invalid && <FieldError errors={errors} />}
          </Field>
        )
      }}
    </form.Field>
  )

  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <PageHeader
        back={
          <BackButton link={<Link to="/admin/recurring" />}>
            Back to recurring
          </BackButton>
        }
        title={schedule ? 'Edit schedule' : 'New schedule'}
        description="The daily job creates an invoice from these lines when the next run date arrives."
      >
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(submitting) => (
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save schedule'}
            </Button>
          )}
        </form.Subscribe>
      </PageHeader>

      {prefill && (
        <p className="rounded-lg border p-3 text-sm" role="note">
          Prefilled from the quote by {prefill.contactName} (
          {prefill.contactEmail}).{' '}
          {prefill.clientMissing
            ? 'No client has that email, so one will be created from the quote contact unless you choose another.'
            : 'Review the lines and the first run date before saving.'}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup className="md:grid md:grid-cols-2">
            <form.Field name="clientId">
              {(field) => {
                const errors = withServerError(
                  'clientId',
                  field.state.meta.errors,
                )
                const invalid = errors.length > 0
                const selected = clients.find((c) => c.id === field.state.value)
                return (
                  <Field data-invalid={invalid} className="md:col-span-2">
                    <FieldLabel htmlFor="recurring-clientId">Client</FieldLabel>
                    <SearchSelect
                      id="recurring-clientId"
                      value={field.state.value}
                      invalid={invalid}
                      placeholder={
                        field.state.value && !selected
                          ? 'Archived client'
                          : prefill?.clientMissing
                            ? `New client: ${prefill.contactName}`
                            : 'Choose a client'
                      }
                      emptyText="No clients found."
                      options={clients.map((c) => ({
                        value: c.id,
                        label: c.company ? `${c.name} (${c.company})` : c.name,
                      }))}
                      onValueChange={field.handleChange}
                    />
                    {invalid && <FieldError errors={errors} />}
                  </Field>
                )
              }}
            </form.Field>
            <form.Field name="interval">
              {(field) => (
                <Field>
                  <FieldLabel htmlFor="recurring-interval">Interval</FieldLabel>
                  <Select
                    value={field.state.value}
                    onValueChange={(v) => v && field.handleChange(v)}
                  >
                    <SelectTrigger id="recurring-interval" className="w-full">
                      <SelectValue>
                        {RECURRING_INTERVAL_LABELS[field.state.value]}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {recurringIntervals.map((value) => (
                        <SelectItem key={value} value={value}>
                          {RECURRING_INTERVAL_LABELS[value]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </form.Field>
            <form.Field name="nextRunDate">
              {(field) => {
                const errors = withServerError(
                  'nextRunDate',
                  field.state.meta.errors,
                )
                const invalid = errors.length > 0
                return (
                  <Field data-invalid={invalid}>
                    <FieldLabel htmlFor="recurring-nextRunDate">
                      {schedule ? 'Next run date' : 'First run date'}
                    </FieldLabel>
                    <Input
                      id="recurring-nextRunDate"
                      type="date"
                      value={field.state.value}
                      aria-invalid={invalid}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                    />
                    {invalid && <FieldError errors={errors} />}
                  </Field>
                )
              }}
            </form.Field>
            <Field>
              <FieldLabel htmlFor="recurring-ends">Ends</FieldLabel>
              <Select
                value={ends}
                onValueChange={(v) => v && changeEnds(v as Ends)}
              >
                <SelectTrigger id="recurring-ends" className="w-full">
                  <SelectValue>{ENDS_LABELS[ends]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(ENDS_LABELS) as Ends[])
                    .filter((value) => value !== 'both' || savedBoth)
                    .map((value) => (
                      <SelectItem key={value} value={value}>
                        {ENDS_LABELS[value]}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
            {ENDS_ON_DATE.includes(ends) &&
              endField('endDate', 'End date', { type: 'date' })}
            {ENDS_AFTER_RUNS.includes(ends) &&
              endField('maxRuns', 'Number of runs', { inputMode: 'numeric' })}
            <form.Field name="autoSend">
              {(field) => (
                <Field orientation="horizontal" className="md:col-span-2">
                  <Checkbox
                    id="recurring-autoSend"
                    checked={field.state.value}
                    onCheckedChange={(checked) =>
                      field.handleChange(checked === true)
                    }
                  />
                  <FieldContent>
                    <FieldLabel htmlFor="recurring-autoSend">
                      Send automatically
                    </FieldLabel>
                    <FieldDescription>
                      Emails each new invoice to the client. When off, the
                      invoice stays a draft.
                    </FieldDescription>
                  </FieldContent>
                </Field>
              )}
            </form.Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Next runs</CardTitle>
          <CardDescription>
            Each invoice is due {context.paymentTermDays}{' '}
            {context.paymentTermDays === 1 ? 'day' : 'days'} after its run, from
            the payment term in settings.
          </CardDescription>
        </CardHeader>
        <CardContent data-testid="recurring-preview">
          <form.Subscribe selector={(s) => s.values}>
            {(values) => {
              if (!dateSchema.safeParse(values.nextRunDate).success) {
                return (
                  <p className="text-sm text-muted-foreground">
                    Choose a run date to see the next runs.
                  </p>
                )
              }
              const limit = values.maxRuns?.trim() ?? ''
              const dates = upcomingRuns(
                {
                  interval: values.interval,
                  nextRunDate: values.nextRunDate,
                  endDate: values.endDate || null,
                  maxRuns: /^[1-9]\d*$/.test(limit) ? Number(limit) : null,
                  runCount: progress.runCount,
                },
                today,
              )
              if (dates.length === 0) {
                return (
                  <p className="text-sm text-muted-foreground">
                    This schedule has ended. It makes no more invoices.
                  </p>
                )
              }
              const { total } = previewTotals({
                items: values.items,
                taxRate: bpsToPercent(context.taxRateBps),
                discount: '0',
              })
              return (
                <div className="flex flex-col gap-3">
                  <ul className="flex flex-col divide-y text-sm">
                    {dates.map((date) => (
                      <li
                        key={date}
                        className="flex justify-between gap-4 py-2 first:pt-0 last:pb-0"
                      >
                        <span>{formatDay(date)}</span>
                        <span className="tabular-nums">{money(total)}</span>
                      </li>
                    ))}
                  </ul>
                  {!progress.active && (
                    <p className="text-sm text-muted-foreground">
                      The schedule is paused, so none of these run until you
                      resume it.
                    </p>
                  )}
                </div>
              )
            }}
          </form.Subscribe>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Line items</CardTitle>
          <CardDescription>
            Copied onto every invoice this schedule creates, in{' '}
            {context.currency}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form.Field name="items" mode="array">
            {(itemsField) => {
              const listErrors = withServerError(
                'items',
                itemsField.state.meta.errors,
              )
              return (
                <div className="flex flex-col gap-4">
                  {itemsField.state.value.map((_, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-[5rem_minmax(0,1fr)_auto] items-start gap-3 rounded-lg border p-3"
                      data-testid="recurring-line"
                    >
                      {(
                        [
                          ['description', 'Description', {}],
                          [
                            'quantity',
                            'Qty',
                            { inputMode: 'numeric' as const },
                          ],
                          [
                            'unitPrice',
                            'Unit price',
                            { inputMode: 'decimal' as const },
                          ],
                        ] as const
                      ).map(([key, label, props]) => (
                        <form.Field key={key} name={`items[${index}].${key}`}>
                          {(field) => {
                            const errors = withServerError(
                              `items.${index}.${key}`,
                              field.state.meta.errors,
                            )
                            const invalid = errors.length > 0
                            return (
                              <Field
                                data-invalid={invalid}
                                className={cn(
                                  key === 'description' && 'col-span-full',
                                )}
                              >
                                <FieldLabel
                                  htmlFor={`recurring-item-${index}-${key}`}
                                >
                                  {label}
                                </FieldLabel>
                                <Input
                                  id={`recurring-item-${index}-${key}`}
                                  value={field.state.value}
                                  aria-invalid={invalid}
                                  onBlur={field.handleBlur}
                                  onChange={(e) =>
                                    field.handleChange(e.target.value)
                                  }
                                  {...props}
                                />
                                {invalid && <FieldError errors={errors} />}
                              </Field>
                            )
                          }}
                        </form.Field>
                      ))}
                      <Field>
                        <FieldLabel aria-hidden className="invisible">
                          Remove
                        </FieldLabel>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove line ${index + 1}`}
                          onClick={() => itemsField.removeValue(index)}
                        >
                          <Trash2Icon />
                        </Button>
                      </Field>
                      <form.Field name={`items[${index}].taxable`}>
                        {(field) => (
                          <Field
                            orientation="horizontal"
                            className="col-span-full"
                          >
                            <Checkbox
                              id={`recurring-item-${index}-taxable`}
                              checked={field.state.value ?? true}
                              onCheckedChange={(checked) =>
                                field.handleChange(checked)
                              }
                            />
                            <FieldLabel
                              htmlFor={`recurring-item-${index}-taxable`}
                            >
                              Taxable
                            </FieldLabel>
                          </Field>
                        )}
                      </form.Field>
                    </div>
                  ))}
                  {listErrors.length > 0 && <FieldError errors={listErrors} />}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={
                        itemsField.state.value.length >= MAX_RECURRING_ITEMS
                      }
                      onClick={() =>
                        itemsField.pushValue({ ...emptyInvoiceItem })
                      }
                    >
                      <PlusIcon />
                      Add line
                    </Button>
                    <form.Subscribe selector={(s) => s.values.interval}>
                      {(interval) => {
                        // Any other billing would charge at the wrong rate.
                        const services = context.services.filter(
                          (s) => s.billing === interval,
                        )
                        return (
                          <>
                            <SearchSelect
                              aria-label="Add from a service"
                              value={null}
                              disabled={
                                itemsField.state.value.length >=
                                  MAX_RECURRING_ITEMS || services.length === 0
                              }
                              placeholder="Add from a service"
                              emptyText="No services found."
                              contentClassName="min-w-72"
                              options={services.map((s) => ({
                                value: s.id,
                                label: `${s.name} (${money(s.unitPrice)})`,
                              }))}
                              onValueChange={(serviceId) => {
                                const service = context.services.find(
                                  (s) => s.id === serviceId,
                                )
                                if (!service) return
                                // The schedule keeps its own copy of the line.
                                const line = {
                                  ...emptyInvoiceItem,
                                  description: service.name,
                                  quantity: String(service.minQuantity),
                                  unitPrice: minorToDecimal(service.unitPrice),
                                  taxable: service.taxable,
                                }
                                if (!isStarterRow(itemsField.state.value)) {
                                  itemsField.pushValue(line)
                                  return
                                }
                                // Field by field, so errors from a failed save
                                // clear as they would when typed.
                                for (const key of [
                                  'description',
                                  'quantity',
                                  'unitPrice',
                                  'taxable',
                                ] as const) {
                                  form.setFieldValue(
                                    `items[0].${key}`,
                                    line[key],
                                  )
                                }
                              }}
                            />
                            {services.length === 0 && (
                              <p className="w-full text-sm text-muted-foreground">
                                No service is billed{' '}
                                {RECURRING_INTERVAL_LABELS[
                                  interval
                                ].toLowerCase()}
                                .
                              </p>
                            )}
                          </>
                        )
                      }}
                    </form.Subscribe>
                  </div>
                </div>
              )
            }}
          </form.Field>
        </CardContent>
      </Card>
    </form>
  )
}
