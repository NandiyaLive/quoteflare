import { useState } from 'react'
import { useForm } from '@tanstack/react-form'
import { useRouter } from '@tanstack/react-router'
import { CopyIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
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
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { callAction, toastFormErrors } from '#/lib/action-errors'
import {
  API_AREAS,
  API_LEVELS,
  createApiKeySchema,
  noPermissions,
  readAllButSettings,
  type ApiLevel,
  type CreateApiKeyValues,
} from '#/lib/api-keys'
import type { ApiKeyRow } from '#/server/api-keys'
import {
  createApiKeyAction,
  updateApiKeyPermissionsAction,
} from '#/server/api-keys-actions'
import { areaDetails, levelLabels } from './api-key-areas'

export function ApiKeyDialog({
  open,
  apiKey,
  onClose,
}: {
  open: boolean
  /** The key being edited, or null to create one. */
  apiKey: ApiKeyRow | null
  onClose: () => void
}) {
  const [createdKey, setCreatedKey] = useState<string | null>(null)

  const close = () => {
    setCreatedKey(null)
    onClose()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && close()}
      // A stray click outside must not discard a key that is shown only once.
      disablePointerDismissal={createdKey !== null}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {open &&
          (createdKey ? (
            <CreatedKey value={createdKey} onDone={close} />
          ) : (
            <ApiKeyForm
              apiKey={apiKey}
              onCreated={setCreatedKey}
              onDone={close}
            />
          ))}
      </DialogContent>
    </Dialog>
  )
}

function CreatedKey({ value, onDone }: { value: string; onDone: () => void }) {
  const copy = () =>
    navigator.clipboard.writeText(value).then(
      () => toast.success('Key copied.'),
      () => toast.error('Could not copy. Select the key and copy it.'),
    )

  return (
    <>
      <DialogHeader>
        <DialogTitle>Copy your new key</DialogTitle>
        <DialogDescription>
          This is the only time the key is shown. If you lose it, revoke it and
          create another.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="api-key-value">API key</FieldLabel>
        <InputGroup>
          <InputGroupInput
            id="api-key-value"
            readOnly
            value={value}
            className="font-mono"
            onFocus={(e) => e.target.select()}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              aria-label="Copy key"
              onClick={() => void copy()}
            >
              <CopyIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </Field>
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  )
}

function ApiKeyForm({
  apiKey,
  onCreated,
  onDone,
}: {
  apiKey: ApiKeyRow | null
  onCreated: (key: string) => void
  onDone: () => void
}) {
  const router = useRouter()
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})

  const defaultValues: CreateApiKeyValues = {
    name: apiKey?.name ?? '',
    permissions: apiKey?.permissions ?? noPermissions,
  }

  const form = useForm({
    defaultValues,
    validators: { onSubmit: createApiKeySchema },
    onSubmit: async ({ value }) => {
      setServerErrors({})
      if (apiKey) {
        const result = await callAction(
          () =>
            updateApiKeyPermissionsAction({
              data: { id: apiKey.id, permissions: value.permissions },
            }),
          'Could not save the key. Try again.',
        )
        if (!result) return
        if (result.ok) toast.success('Permissions saved.')
        else toast.error('This key was revoked or no longer exists.')
        await router.invalidate()
        onDone()
        return
      }
      const result = await callAction(
        () => createApiKeyAction({ data: value }),
        'Could not create the key. Try again.',
      )
      if (!result) return
      if (!result.ok) {
        setServerErrors(result.errors)
        toastFormErrors(result.errors)
        return
      }
      onCreated(result.key)
      await router.invalidate()
    },
  })

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {apiKey ? `Permissions for ${apiKey.name}` : 'New API key'}
        </DialogTitle>
        <DialogDescription>
          {apiKey
            ? 'Changes apply from the next request this key makes.'
            : 'Give the key only what its task needs. Write includes read.'}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        {!apiKey && (
          <form.Field name="name">
            {(field) => {
              const errors = serverErrors.name
                ? [...field.state.meta.errors, { message: serverErrors.name }]
                : field.state.meta.errors
              const invalid = errors.length > 0
              return (
                <Field data-invalid={invalid}>
                  <FieldLabel htmlFor="api-key-name">Name</FieldLabel>
                  <Input
                    id="api-key-name"
                    name="name"
                    autoComplete="off"
                    placeholder="Claude Code on my laptop"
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
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() =>
            form.setFieldValue('permissions', { ...readAllButSettings })
          }
        >
          Read everything except settings
        </Button>
        {API_AREAS.map((area) => (
          <form.Field key={area} name={`permissions.${area}`}>
            {(field) => (
              <FieldSet className="gap-2">
                <FieldContent>
                  <FieldLegend variant="label" className="mb-0">
                    {areaDetails[area].label}
                  </FieldLegend>
                  <FieldDescription>{areaDetails[area].help}</FieldDescription>
                </FieldContent>
                <RadioGroup
                  aria-label={areaDetails[area].label}
                  className="flex gap-6"
                  value={field.state.value}
                  onValueChange={(next) => field.handleChange(next as ApiLevel)}
                >
                  {API_LEVELS.map((level) => (
                    <Field
                      key={level}
                      orientation="horizontal"
                      className="w-auto"
                    >
                      <RadioGroupItem
                        id={`api-key-${area}-${level}`}
                        value={level}
                      />
                      <FieldLabel htmlFor={`api-key-${area}-${level}`}>
                        {levelLabels[level]}
                      </FieldLabel>
                    </Field>
                  ))}
                </RadioGroup>
              </FieldSet>
            )}
          </form.Field>
        ))}
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(submitting) => (
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : apiKey ? 'Save' : 'Create key'}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}
