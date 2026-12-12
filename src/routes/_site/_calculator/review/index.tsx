import { getQuoteConfig } from '#/server/quote-actions'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useForm } from '@tanstack/react-form'
import { CheckCircle2Icon, DownloadIcon } from 'lucide-react'
import { toast } from 'sonner'
import { PrintPortal, printPortal } from '@/components/common/print-portal'
import { Turnstile } from '@/components/common/turnstile'
import { QuoteDocument } from '@/components/quote/quote-document'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { quoteFormSchema, quoteSections } from '#/lib/quotes'
import { submitQuoteAction } from '#/server/quote-actions'
import {
  clearSavedCalculator,
  useCalculator,
} from '../-components/calculator-context'
import { callAction } from '#/lib/action-errors'
import { localToday } from '#/lib/leads'
import { stepTitle } from '../-components/step-title'

export const Route = createFileRoute('/_site/_calculator/review/')({
  loader: () => getQuoteConfig(),
  head: ({ matches }) => ({
    meta: [{ title: stepTitle(matches, 'Request a quote') }],
  }),
  component: ReviewPage,
})

const ESTIMATE_SECTIONS = quoteSections({
  itemDetails: false,
  signature: false,
})

function ReviewPage() {
  const { turnstileSiteKey, business, timeZone } = Route.useLoaderData()
  const {
    catalog,
    state,
    evaluation,
    displayCurrency,
    reset,
    sentTo,
    setSentTo,
  } = useCalculator()
  const navigate = useNavigate()
  const [token, setToken] = useState('')
  const [widgetKey, setWidgetKey] = useState(0)

  // Leaving the step brings the form and the step tabs back.
  useEffect(() => () => setSentTo(null), [setSentTo])

  const selections = catalog.services.flatMap((service) => {
    const choice = state[service.id]
    if (!choice || evaluation.problems[service.id]) return []
    return [
      {
        serviceId: service.id,
        quantity: Number(choice.quantity),
        optionIds: choice.optionIds,
      },
    ]
  })
  const hasProblems = Object.keys(evaluation.problems).length > 0
  const unpriced = catalog.services
    .filter((service) => evaluation.problems[service.id])
    .map((service) => service.name)

  const form = useForm({
    defaultValues: {
      name: '',
      email: '',
      phone: '',
      message: '',
      website: '',
    },
    validators: { onSubmit: quoteFormSchema },
    onSubmit: async ({ value }) => {
      if (!token) {
        toast.error('Complete the spam check.')
        return
      }
      const result = await callAction(
        () =>
          submitQuoteAction({
            data: {
              ...value,
              turnstileToken: token,
              selections,
              displayCurrency:
                displayCurrency === catalog.currency
                  ? undefined
                  : displayCurrency,
            },
          }),
        'Could not send your quote request. Try again.',
      )
      if (!result) {
        setToken('')
        setWidgetKey((key) => key + 1)
        return
      }
      if (result.ok) {
        toast.success('Quote request sent.')
        clearSavedCalculator()
        setSentTo(value.email.trim())
        return
      }
      toast.error(result.error)
      setToken('')
      setWidgetKey((key) => key + 1)
    },
  })

  if (sentTo) {
    return (
      <Alert data-testid="quote-confirmation">
        <CheckCircle2Icon />
        <AlertTitle>Quote request sent</AlertTitle>
        <AlertDescription className="flex flex-col items-start gap-3">
          <p>Thank you. We sent a copy to {sentTo} and will reply there.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              reset()
              void navigate({ to: '/' })
            }}
          >
            Start a new estimate
          </Button>
        </AlertDescription>
      </Alert>
    )
  }

  const text = (
    name: 'name' | 'email' | 'phone',
    label: string,
    props: React.ComponentProps<typeof Input> = {},
  ) => (
    <form.Field name={name}>
      {(field) => {
        const errors = field.state.meta.errors
        const invalid = errors.length > 0
        return (
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
            <Input
              id={field.name}
              name={field.name}
              value={field.state.value}
              aria-invalid={invalid}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              {...props}
            />
            {invalid && <FieldError errors={errors} />}
          </Field>
        )
      }}
    </form.Field>
  )

  const blocked =
    selections.length === 0 || hasProblems || turnstileSiteKey === ''

  const estimate = (clientName: string) => (
    <QuoteDocument
      title="Estimate"
      business={{ ...business, address: '', signerName: '' }}
      quote={{
        number: null,
        clientName,
        clientEmail: '',
        clientCompany: '',
        projectTitle: '',
        projectSubtitle: '',
        intro: [
          'This is an estimate. The final price is confirmed in your quote.',
          unpriced.length > 0 &&
            `Not priced yet, so left out: ${unpriced.join(', ')}.`,
        ]
          .filter(Boolean)
          .join(' '),
        terms: '',
        date: localToday(new Date(), timeZone),
        validUntil: null,
        taxRateBps: catalog.taxRateBps,
        currency: catalog.currency,
        display:
          displayCurrency === catalog.currency
            ? null
            : {
                currency: displayCurrency,
                rate: catalog.rates[displayCurrency],
              },
      }}
      sections={ESTIMATE_SECTIONS}
      breakdown={evaluation.breakdown}
    />
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle>Request a quote</CardTitle>
        <CardDescription>
          Send your selection to us. We recalculate the price and reply by
          email.
        </CardDescription>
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
            {selections.length === 0 && (
              <Alert>
                <AlertDescription>
                  Select at least one service on the Scope page first.
                </AlertDescription>
              </Alert>
            )}
            {hasProblems && (
              <Alert variant="destructive">
                <AlertDescription>
                  Fix the highlighted services on the Scope page before sending.
                </AlertDescription>
              </Alert>
            )}
            {text('name', 'Name', { autoComplete: 'name' })}
            {text('email', 'Email', { type: 'email', autoComplete: 'email' })}
            {text('phone', 'Phone or WhatsApp (optional)', {
              type: 'tel',
              autoComplete: 'tel',
            })}
            <form.Field name="message">
              {(field) => {
                const errors = field.state.meta.errors
                const invalid = errors.length > 0
                return (
                  <Field data-invalid={invalid}>
                    <FieldLabel htmlFor="message">
                      Message (optional)
                    </FieldLabel>
                    <Textarea
                      id="message"
                      name="message"
                      rows={4}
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
            <form.Field name="website">
              {(field) => (
                <div aria-hidden="true" className="absolute left-[-9999px]">
                  <label htmlFor="website">Leave this field empty</label>
                  <input
                    id="website"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                </div>
              )}
            </form.Field>
            {turnstileSiteKey ? (
              <Turnstile
                siteKey={turnstileSiteKey}
                resetKey={widgetKey}
                onToken={setToken}
              />
            ) : (
              <Alert variant="destructive">
                <AlertDescription>
                  Quote requests are unavailable right now.
                </AlertDescription>
              </Alert>
            )}
          </FieldGroup>
        </CardContent>
        <CardFooter>
          <form.Subscribe
            selector={(s) => ({
              submitting: s.isSubmitting,
              name: s.values.name.trim(),
            })}
          >
            {({ submitting, name }) => (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  disabled={blocked || submitting || !token}
                >
                  {submitting
                    ? 'Sending...'
                    : turnstileSiteKey && !token
                      ? 'Checking...'
                      : 'Send quote request'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={selections.length === 0}
                  onClick={() => printPortal('Estimate')}
                >
                  <DownloadIcon data-icon="inline-start" />
                  Download PDF
                </Button>
                {selections.length > 0 && (
                  <PrintPortal>{estimate(name)}</PrintPortal>
                )}
              </div>
            )}
          </form.Subscribe>
        </CardFooter>
      </form>
    </Card>
  )
}
