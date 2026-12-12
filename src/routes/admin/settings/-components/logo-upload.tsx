import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { LOGO_ACCEPT } from '#/lib/settings'
import { uploadLogo } from '#/server/settings-actions'
import { toast } from 'sonner'
import { describeFailure } from '#/lib/action-errors'

/** A `data:` URL, because the site's CSP blocks `blob:` images. */
const asDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

export function LogoUpload({ logoKey }: { logoKey: string | null }) {
  const router = useRouter()
  /** The chosen file, shown while it uploads. */
  const [preview, setPreview] = useState<string | null>(null)

  async function upload(input: HTMLInputElement) {
    const file = input.files?.[0]
    if (!file) return
    try {
      setPreview(await asDataUrl(file))
      const body = new FormData()
      body.set('logo', file)
      const result = await uploadLogo({ data: body })
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success('Logo uploaded.')
      await router.invalidate()
    } catch (error) {
      console.error(error)
      toast.error(describeFailure(error, 'The upload failed. Try again.'))
    } finally {
      setPreview(null)
      // So the same file can be chosen again.
      input.value = ''
    }
  }

  const shown =
    preview ?? (logoKey ? `/files/logo?v=${encodeURIComponent(logoKey)}` : null)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Logo</CardTitle>
        <CardDescription>
          Shown on your invoices, quotes and estimate PDFs, and at the top of
          the public calculator.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {shown ? (
          <img
            src={shown}
            alt={preview ? 'Chosen logo' : 'Current logo'}
            className="max-h-24 w-fit rounded-md border bg-muted p-2"
          />
        ) : (
          <p className="text-sm text-muted-foreground">No logo uploaded yet.</p>
        )}
        <Field>
          <FieldLabel htmlFor="logo">Upload a new logo</FieldLabel>
          <Input
            id="logo"
            type="file"
            accept={LOGO_ACCEPT}
            disabled={preview !== null}
            onChange={(e) => void upload(e.currentTarget)}
          />
          <FieldDescription>
            {preview
              ? 'Uploading...'
              : 'PNG, JPG or SVG, 1 MB maximum. It uploads as soon as you choose it.'}
          </FieldDescription>
        </Field>
      </CardContent>
    </Card>
  )
}
