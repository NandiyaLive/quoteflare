import { useState } from 'react'
import { useForm } from '@tanstack/react-form'
import { useRouter } from '@tanstack/react-router'
import { TriangleAlertIcon } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  MultiSelect,
  MultiSelectContent,
  MultiSelectItem,
  MultiSelectTrigger,
  MultiSelectValue,
} from '@/components/ui/multi-select'
import { SearchSelect } from '@/components/common/search-select'
import { Textarea } from '@/components/ui/textarea'
import { CURRENCY_OPTIONS } from '#/lib/currencies'
import { formatTime } from '#/lib/format'
import {
  DEFAULT_CALCULATOR_DESCRIPTION,
  DEFAULT_CALCULATOR_TITLE,
  dailyRunTime,
  hasPaymentDetails,
  settingsSchema,
  type SettingsFormValues,
} from '#/lib/settings'
import { updateSettings } from '#/server/settings-actions'
import { toast } from 'sonner'
import { callAction, toastFormErrors } from '#/lib/action-errors'

type FieldName = Exclude<
  keyof SettingsFormValues,
  'sendReminders' | 'sendLeadDigest' | 'approvedCurrencies'
>

function RequiredMark() {
  return (
    <span aria-hidden="true" className="text-red-500">
      *
    </span>
  )
}

/** Every zone, with `current` added when this runtime's list leaves it out. */
const timeZoneOptions = (current: string) =>
  [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', current])].map(
    (zone) => ({ value: zone, label: zone.replaceAll('_', ' ') }),
  )

export type SettingsSection = 'general' | 'invoicing' | 'leads'

const SECTION_COPY: Record<
  SettingsSection,
  { title: string; description: string }
> = {
  general: {
    title: 'General',
    description:
      'How your business appears on invoices and the public calculator.',
  },
  invoicing: {
    title: 'Invoicing',
    description: 'Invoice defaults and where clients pay you.',
  },
  leads: {
    title: 'Leads',
    description: 'The morning summary of leads that are due.',
  },
}

export function SettingsForm({
  initial,
  section,
}: {
  initial: SettingsFormValues
  section: SettingsSection
}) {
  const router = useRouter()
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})

  const form = useForm({
    defaultValues: initial,
    validators: { onSubmit: settingsSchema },
    onSubmit: async ({ value }) => {
      setServerErrors({})
      const result = await callAction(
        () => updateSettings({ data: value }),
        'Could not save the settings. Try again.',
      )
      if (!result) return
      if (result.ok) {
        toast.success('Settings saved.')
        await router.invalidate()
        return
      }
      setServerErrors(result.errors)
      toastFormErrors(result.errors)
    },
  })

  const fieldErrors = (
    name: string,
    errors: Array<{ message?: string } | undefined>,
  ) =>
    serverErrors[name] ? [...errors, { message: serverErrors[name] }] : errors

  const currencyOptions = CURRENCY_OPTIONS.map((c) => ({
    value: c.code,
    label: `${c.code} - ${c.name}`,
  }))

  const text = (
    name: FieldName,
    label: string,
    props: React.ComponentProps<typeof Input> = {},
    description?: string,
  ) => (
    <form.Field name={name}>
      {(field) => {
        const errors = fieldErrors(field.name, field.state.meta.errors)
        const invalid = errors.length > 0
        return (
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor={field.name}>
              {label}
              {props.required && <RequiredMark />}
            </FieldLabel>
            <Input
              id={field.name}
              name={field.name}
              value={field.state.value}
              aria-invalid={invalid}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              {...props}
            />
            {description && <FieldDescription>{description}</FieldDescription>}
            {invalid && <FieldError errors={errors} />}
          </Field>
        )
      }}
    </form.Field>
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle>{SECTION_COPY[section].title}</CardTitle>
        <CardDescription>{SECTION_COPY[section].description}</CardDescription>
      </CardHeader>
      <form
        noValidate
        className="flex flex-col gap-(--card-spacing)"
        onSubmit={(e) => {
          e.preventDefault()
          void form.handleSubmit()
        }}
      >
        <CardContent>
          <FieldGroup>
            {section === 'invoicing' && !hasPaymentDetails(initial) && (
              <Alert data-testid="no-payment-details">
                <TriangleAlertIcon />
                <AlertDescription>
                  Your invoices show no way to pay. Add bank details or payment
                  instructions, or put a payment link on each invoice.
                </AlertDescription>
              </Alert>
            )}
            {section === 'general' && (
              <FieldSet className="rounded-lg border p-4">
                <FieldLegend>Business</FieldLegend>
                <FieldDescription>
                  Your name and contact details as they appear on invoices.
                </FieldDescription>
                <FieldGroup className="md:grid md:grid-cols-2">
                  {text('businessName', 'Business name', {
                    required: true,
                    autoComplete: 'organization',
                    placeholder: 'Acme Studio',
                  })}
                  {text('email', 'Email', {
                    type: 'email',
                    autoComplete: 'email',
                    placeholder: 'hello@acme.example',
                  })}
                  {text(
                    'phone',
                    'Phone',
                    { type: 'tel', autoComplete: 'tel' },
                    'For example +94 77 123 4567.',
                  )}
                  <form.Field name="address">
                    {(field) => {
                      const errors = fieldErrors(
                        field.name,
                        field.state.meta.errors,
                      )
                      const invalid = errors.length > 0
                      return (
                        <Field data-invalid={invalid} className="md:col-span-2">
                          <FieldLabel htmlFor="address">Address</FieldLabel>
                          <Textarea
                            id="address"
                            name="address"
                            rows={3}
                            value={field.state.value}
                            aria-invalid={invalid}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value)}
                          />
                          <FieldDescription>
                            Printed on invoices and quotes as written, one line
                            each for the street, the city and the country.
                          </FieldDescription>
                          {invalid && <FieldError errors={errors} />}
                        </Field>
                      )
                    }}
                  </form.Field>
                  <form.Field name="timeZone">
                    {(field) => {
                      const errors = fieldErrors(
                        field.name,
                        field.state.meta.errors,
                      )
                      const invalid = errors.length > 0
                      return (
                        <Field data-invalid={invalid} className="md:col-span-2">
                          <FieldLabel htmlFor="timeZone">Time zone</FieldLabel>
                          <SearchSelect
                            id="timeZone"
                            value={field.state.value}
                            options={timeZoneOptions(field.state.value)}
                            placeholder="Search time zones"
                            emptyText="No time zone found."
                            invalid={invalid}
                            onValueChange={field.handleChange}
                          />
                          <FieldDescription>
                            Times in the admin and the lead summary use this
                            zone.
                          </FieldDescription>
                          {invalid && <FieldError errors={errors} />}
                        </Field>
                      )
                    }}
                  </form.Field>
                </FieldGroup>
              </FieldSet>
            )}
            {section === 'general' && (
              <FieldSet className="rounded-lg border p-4">
                <FieldLegend>Public calculator</FieldLegend>
                <FieldDescription>
                  The heading and browser tab title on the page clients use to
                  build an estimate.
                </FieldDescription>
                <FieldGroup>
                  {text(
                    'calculatorTitle',
                    'Title',
                    { placeholder: DEFAULT_CALCULATOR_TITLE },
                    'Leave empty to use the default.',
                  )}
                  <form.Field name="calculatorDescription">
                    {(field) => {
                      const errors = fieldErrors(
                        field.name,
                        field.state.meta.errors,
                      )
                      const invalid = errors.length > 0
                      return (
                        <Field data-invalid={invalid}>
                          <FieldLabel htmlFor="calculatorDescription">
                            Description
                          </FieldLabel>
                          <Textarea
                            id="calculatorDescription"
                            name="calculatorDescription"
                            rows={2}
                            placeholder={DEFAULT_CALCULATOR_DESCRIPTION}
                            value={field.state.value}
                            aria-invalid={invalid}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value)}
                          />
                          <FieldDescription>
                            Shown under the title and used as the search result
                            description. Leave empty to use the default.
                          </FieldDescription>
                          {invalid && <FieldError errors={errors} />}
                        </Field>
                      )
                    }}
                  </form.Field>
                </FieldGroup>
              </FieldSet>
            )}
            {section === 'invoicing' && (
              <FieldSet className="rounded-lg border p-4">
                <FieldLegend>Invoicing</FieldLegend>
                <FieldDescription>
                  Defaults applied to new invoices.
                </FieldDescription>
                <FieldGroup className="md:grid md:grid-cols-2">
                  <form.Field name="currency">
                    {(field) => (
                      <Field>
                        <FieldLabel htmlFor="currency">
                          Base currency
                          <RequiredMark />
                        </FieldLabel>
                        <SearchSelect
                          id="currency"
                          value={field.state.value}
                          options={currencyOptions}
                          placeholder="Search currencies"
                          emptyText="No currency found."
                          onValueChange={field.handleChange}
                        />
                        <FieldDescription>
                          Prices, invoices and quotes are in this currency.
                        </FieldDescription>
                      </Field>
                    )}
                  </form.Field>
                  <form.Subscribe selector={(s) => s.values.currency}>
                    {(base) => (
                      <form.Field name="approvedCurrencies">
                        {(field) => (
                          <Field>
                            <FieldLabel htmlFor="approvedCurrencies">
                              Approved currencies
                            </FieldLabel>
                            <MultiSelect
                              values={field.state.value.filter(
                                (c) => c !== base,
                              )}
                              onValuesChange={field.handleChange}
                            >
                              <MultiSelectTrigger
                                id="approvedCurrencies"
                                className="w-full"
                              >
                                <MultiSelectValue
                                  placeholder="None"
                                  overflowBehavior="cutoff"
                                />
                              </MultiSelectTrigger>
                              <MultiSelectContent
                                search={{
                                  placeholder: 'Search currencies',
                                  emptyMessage: 'No currency found.',
                                }}
                              >
                                {CURRENCY_OPTIONS.filter(
                                  (c) => c.code !== base,
                                ).map((c) => (
                                  <MultiSelectItem
                                    key={c.code}
                                    value={c.code}
                                    badgeLabel={c.code}
                                    keywords={[c.name]}
                                  >
                                    {c.code} - {c.name}
                                  </MultiSelectItem>
                                ))}
                              </MultiSelectContent>
                            </MultiSelect>
                            <FieldDescription>
                              Clients can view prices in these currencies,
                              converted at the daily rate from Frankfurter. A
                              quote keeps the rate the client saw, and its total
                              stays in the base currency.
                            </FieldDescription>
                          </Field>
                        )}
                      </form.Field>
                    )}
                  </form.Subscribe>
                  {text(
                    'taxRate',
                    'Tax rate (%)',
                    { required: true, inputMode: 'decimal', placeholder: '15' },
                    'Default for new invoices, for example 15 or 7.5.',
                  )}
                  {text('invoicePrefix', 'Invoice prefix', {
                    required: true,
                    placeholder: 'INV',
                  })}
                  {text(
                    'nextInvoiceNumber',
                    'Next invoice number',
                    { required: true, inputMode: 'numeric', placeholder: '1' },
                    'Lowering this below a number already issued will cause a duplicate.',
                  )}
                  {text(
                    'paymentTermDays',
                    'Payment term (days)',
                    { required: true, inputMode: 'numeric', placeholder: '14' },
                    'Days between the issue date and the due date on recurring invoices.',
                  )}
                  {text(
                    'quoteValidityDays',
                    'Quote validity (days)',
                    { required: true, inputMode: 'numeric', placeholder: '30' },
                    'How long a quote you send stays open for acceptance.',
                  )}
                  <form.Field name="sendReminders">
                    {(field) => (
                      <Field orientation="horizontal" className="md:col-span-2">
                        <Checkbox
                          id="sendReminders"
                          name="sendReminders"
                          checked={field.state.value}
                          onCheckedChange={(checked) =>
                            field.handleChange(checked === true)
                          }
                        />
                        <FieldContent>
                          <FieldLabel htmlFor="sendReminders">
                            Send automatic reminders
                          </FieldLabel>
                          <FieldDescription>
                            Emails the client 3 days before the due date and 3
                            and 10 days after it, once each.
                          </FieldDescription>
                        </FieldContent>
                      </Field>
                    )}
                  </form.Field>
                </FieldGroup>
              </FieldSet>
            )}
            {section === 'invoicing' && (
              <FieldSet className="rounded-lg border p-4">
                <FieldLegend>Quotes</FieldLegend>
                <FieldDescription>
                  What a new quote starts with.
                </FieldDescription>
                <FieldGroup>
                  {text(
                    'signerName',
                    'Signer name',
                    {},
                    'Your name as it is printed above the business name in the signature block.',
                  )}
                  <form.Field name="quoteTerms">
                    {(field) => {
                      const errors = fieldErrors(
                        field.name,
                        field.state.meta.errors,
                      )
                      const invalid = errors.length > 0
                      return (
                        <Field data-invalid={invalid}>
                          <FieldLabel htmlFor="quoteTerms">
                            Default terms
                          </FieldLabel>
                          <Textarea
                            id="quoteTerms"
                            name="quoteTerms"
                            rows={5}
                            value={field.state.value}
                            aria-invalid={invalid}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value)}
                          />
                          <FieldDescription>
                            One term per line, such as &quot;Payment is due in
                            14 days.&quot; A new quote copies these, and you can
                            change them on each quote.
                          </FieldDescription>
                          {invalid && <FieldError errors={errors} />}
                        </Field>
                      )
                    }}
                  </form.Field>
                </FieldGroup>
              </FieldSet>
            )}
            {section === 'leads' && (
              <FieldSet className="rounded-lg border p-4">
                <FieldLegend>Leads</FieldLegend>
                <FieldGroup>
                  <form.Field name="sendLeadDigest">
                    {(field) => (
                      <Field orientation="horizontal">
                        <Checkbox
                          id="sendLeadDigest"
                          name="sendLeadDigest"
                          checked={field.state.value}
                          onCheckedChange={(checked) =>
                            field.handleChange(checked === true)
                          }
                        />
                        <FieldContent>
                          <FieldLabel htmlFor="sendLeadDigest">
                            Send a morning lead summary
                          </FieldLabel>
                          <FieldDescription>
                            Emails you at{' '}
                            {formatTime(
                              dailyRunTime(initial.timeZone, new Date()),
                            )}{' '}
                            ({initial.timeZone}) with the leads due today.
                            Nothing is sent on days with no leads due.
                          </FieldDescription>
                        </FieldContent>
                      </Field>
                    )}
                  </form.Field>
                </FieldGroup>
              </FieldSet>
            )}
            {section === 'invoicing' && (
              <FieldSet className="rounded-lg border p-4">
                <FieldLegend>Bank details</FieldLegend>
                <FieldDescription>
                  Shown to clients on the invoice so they know where to pay.
                </FieldDescription>
                <FieldGroup className="md:grid md:grid-cols-2">
                  {text('bankName', 'Bank name')}
                  {text('bankBranch', 'Branch')}
                  {text(
                    'bankAccountName',
                    'Account name',
                    {},
                    'The name the account is held in.',
                  )}
                  {text('bankAccountNumber', 'Account number', {
                    inputMode: 'numeric',
                  })}
                  {text(
                    'bankSwiftCode',
                    'SWIFT code',
                    {},
                    'Optional. Needed for payments from abroad, for example CCEYLKLX.',
                  )}
                  <form.Field name="paymentInstructions">
                    {(field) => {
                      const errors = fieldErrors(
                        field.name,
                        field.state.meta.errors,
                      )
                      const invalid = errors.length > 0
                      return (
                        <Field data-invalid={invalid} className="md:col-span-2">
                          <FieldLabel htmlFor="paymentInstructions">
                            Payment instructions
                          </FieldLabel>
                          <Textarea
                            id="paymentInstructions"
                            name="paymentInstructions"
                            rows={4}
                            value={field.state.value}
                            aria-invalid={invalid}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value)}
                          />
                          <FieldDescription>
                            Shown on each invoice below the bank details, for
                            example &quot;Use the invoice number as the payment
                            reference.&quot;
                          </FieldDescription>
                          {invalid && <FieldError errors={errors} />}
                        </Field>
                      )
                    }}
                  </form.Field>
                </FieldGroup>
              </FieldSet>
            )}
          </FieldGroup>
        </CardContent>
        <CardFooter className="gap-3">
          <form.Subscribe selector={(s) => s.isSubmitting}>
            {(submitting) => (
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Saving...' : 'Save settings'}
              </Button>
            )}
          </form.Subscribe>
        </CardFooter>
      </form>
    </Card>
  )
}
