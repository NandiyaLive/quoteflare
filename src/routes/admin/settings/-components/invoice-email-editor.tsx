import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useForm, useStore } from '@tanstack/react-form'
import { useRouter } from '@tanstack/react-router'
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
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  DEFAULT_INVOICE_EMAIL,
  invoiceEmailSettingsSchema,
  invoiceEmailTemplateSchema,
  TEMPLATE_VARIABLES,
  type InvoiceEmailSettings,
  type InvoiceEmailTemplate,
} from '#/lib/email-template'
import {
  previewInvoiceEmail,
  updateInvoiceEmailTemplate,
} from '#/server/settings-actions'
import { toast } from 'sonner'
import { callAction, toastFormErrors } from '#/lib/action-errors'
import { useReportUnsaved } from './unsaved-changes'

export function InvoiceEmailEditor({
  initial,
}: {
  initial: InvoiceEmailSettings
}) {
  const router = useRouter()
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [preview, setPreview] = useState<{
    subject: string
    html: string
  } | null>(null)

  const form = useForm({
    defaultValues: initial,
    validators: { onSubmit: invoiceEmailSettingsSchema },
    onSubmit: async ({ value }) => {
      setServerErrors({})
      const result = await callAction(
        () => updateInvoiceEmailTemplate({ data: value }),
        'Could not save the invoice email. Try again.',
      )
      if (!result) return
      if (result.ok) {
        toast.success('Invoice email saved.')
        form.reset(value)
        await router.invalidate()
        return
      }
      setServerErrors(result.errors)
      toastFormErrors(result.errors)
    },
  })

  const values = useStore(form.store, (s) => s.values)
  useReportUnsaved(
    'invoice-email',
    JSON.stringify(values) !== JSON.stringify(initial),
  )
  useEffect(() => {
    // The preview has no use for the reply-to address, so a half-typed one
    // does not stall it.
    const parsed = invoiceEmailTemplateSchema.safeParse({
      subject: values.subject,
      body: values.body,
      button: values.button,
    })
    if (!parsed.success) return
    let stale = false
    const timer = setTimeout(() => {
      previewInvoiceEmail({ data: parsed.data })
        .then((result) => {
          if (!stale) setPreview(result)
        })
        .catch(() => {})
    }, 400)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [values])

  const field = (
    name: keyof InvoiceEmailTemplate,
    label: string,
    placeholder: string,
    multiline = false,
  ) => (
    <form.Field name={name}>
      {(f) => {
        const errors = serverErrors[name]
          ? [...f.state.meta.errors, { message: serverErrors[name] }]
          : f.state.meta.errors
        const invalid = errors.length > 0
        const shared = {
          id: name,
          name,
          value: f.state.value,
          placeholder,
          'aria-invalid': invalid,
          onBlur: f.handleBlur,
        }
        return (
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor={name}>{label}</FieldLabel>
            {multiline ? (
              <Textarea
                rows={6}
                {...shared}
                onChange={(e) => f.handleChange(e.target.value)}
              />
            ) : (
              <Input
                {...shared}
                onChange={(e) => f.handleChange(e.target.value)}
              />
            )}
            {invalid && <FieldError errors={errors} />}
          </Field>
        )
      }}
    </form.Field>
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invoice email</CardTitle>
        <CardDescription>
          The email clients get with their invoice link. Clear a field to fall
          back to the default. Available placeholders:{' '}
          {TEMPLATE_VARIABLES.map((v) => `{{${v}}}`).join(', ')}.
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
          <div className="grid gap-6 lg:grid-cols-2">
            <FieldGroup>
              <form.Field name="replyToEmail">
                {(f) => {
                  const errors = serverErrors.replyToEmail
                    ? [
                        ...f.state.meta.errors,
                        { message: serverErrors.replyToEmail },
                      ]
                    : f.state.meta.errors
                  const invalid = errors.length > 0
                  return (
                    <Field data-invalid={invalid}>
                      <FieldLabel htmlFor="replyToEmail">
                        Reply-to email
                      </FieldLabel>
                      <Input
                        id="replyToEmail"
                        name="replyToEmail"
                        type="email"
                        placeholder="billing@acme.example"
                        value={f.state.value}
                        aria-invalid={invalid}
                        onBlur={f.handleBlur}
                        onChange={(e) => f.handleChange(e.target.value)}
                      />
                      <FieldDescription>
                        Replies to invoice, reminder and quote emails go here.
                      </FieldDescription>
                      {invalid && <FieldError errors={errors} />}
                    </Field>
                  )
                }}
              </form.Field>
              {field('subject', 'Subject', DEFAULT_INVOICE_EMAIL.subject)}
              {field('body', 'Message', DEFAULT_INVOICE_EMAIL.body, true)}
              <FieldDescription>
                A blank line starts a new paragraph.
              </FieldDescription>
              {field('button', 'Button label', DEFAULT_INVOICE_EMAIL.button)}
            </FieldGroup>
            <div className="lg:sticky lg:top-6 lg:self-start">
              {preview ? (
                <Field>
                  <FieldLabel>Preview</FieldLabel>
                  <p className="text-sm text-muted-foreground">
                    Subject: {preview.subject}
                  </p>
                  <EmailPreviewFrame html={preview.html} />
                </Field>
              ) : null}
            </div>
          </div>
        </CardContent>
        <CardFooter className="gap-3">
          <form.Subscribe selector={(s) => s.isSubmitting}>
            {(submitting) => (
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Saving...' : 'Save invoice email'}
              </Button>
            )}
          </form.Subscribe>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              form.reset({
                ...DEFAULT_INVOICE_EMAIL,
                replyToEmail: values.replyToEmail,
              })
            }
          >
            Reset to default
          </Button>
        </CardFooter>
      </form>
    </Card>
  )
}

/** The width the email layout is designed for, with room around its card. */
const EMAIL_WIDTH = 600
const INITIAL_HEIGHT = 480

/**
 * Shows the email as a client sees it, scaled down to fit a card narrower
 * than the email. The frame takes the height of the email, so none of it is
 * cut off. Scripts stay blocked; `allow-same-origin` only lets this page
 * measure the email's height.
 */
function EmailPreviewFrame({ html }: { html: string }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [boxWidth, setBoxWidth] = useState(EMAIL_WIDTH)
  const [height, setHeight] = useState(INITIAL_HEIGHT)

  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    const observer = new ResizeObserver(([entry]) =>
      setBoxWidth(entry.contentRect.width),
    )
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  const frameWidth = Math.max(boxWidth, EMAIL_WIDTH)
  const scale = boxWidth / frameWidth

  const measure = () => {
    const frame = frameRef.current
    const root = frame?.contentDocument?.documentElement
    if (!frame || !root) return
    // The document is never shorter than the frame, so collapse the frame
    // first to read the email's own height.
    frame.style.height = '0px'
    const next = root.scrollHeight
    frame.style.height = `${next}px`
    setHeight(next)
  }
  // The email reflows when the frame width changes.
  useEffect(measure, [frameWidth])

  return (
    <div
      ref={boxRef}
      className="w-full overflow-hidden rounded-md border bg-white"
      style={{ height: Math.ceil(height * scale) }}
    >
      <iframe
        ref={frameRef}
        title="Invoice email preview"
        sandbox="allow-same-origin"
        srcDoc={html}
        onLoad={measure}
        className="block origin-top-left border-0"
        style={{
          width: frameWidth,
          height,
          transform: `scale(${scale})`,
        }}
      />
    </div>
  )
}
