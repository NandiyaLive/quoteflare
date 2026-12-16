import { Button } from '@react-email/button'
import { Section } from '@react-email/section'
import { Text } from '@react-email/text'
import { EmailLayout } from './email-layout'
import { footerText, joinText, paragraphsOf } from './render'
import { styles } from './theme'

export type InvoiceEmailProps = {
  businessName: string
  heading: string
  /** Message text with placeholders already filled. Blank lines split paragraphs. */
  body: string
  buttonLabel: string
  url: string
  preview: string
}

export function InvoiceEmail({
  businessName,
  heading,
  body,
  buttonLabel,
  url,
  preview,
}: InvoiceEmailProps) {
  const paragraphs = paragraphsOf(body)
  return (
    <EmailLayout
      businessName={businessName}
      heading={heading}
      preview={preview}
    >
      {paragraphs.map((paragraph, i) => (
        <Text key={i} style={styles.paragraph}>
          {paragraph}
        </Text>
      ))}
      <Section style={styles.buttonSection}>
        <Button href={url} style={styles.button}>
          {buttonLabel}
        </Button>
      </Section>
    </EmailLayout>
  )
}

export const invoiceEmailText = ({
  businessName,
  heading,
  body,
  buttonLabel,
  url,
}: InvoiceEmailProps) =>
  joinText([
    businessName,
    heading,
    ...paragraphsOf(body),
    `${buttonLabel} ${url}`,
    ...footerText(businessName),
  ])

InvoiceEmail.PreviewProps = {
  businessName: 'Your business',
  heading: 'Invoice INV-0001',
  body: 'Invoice INV-0001 from Your business is ready.\n\nAmount due: USD 1,100.00\nDue date: 1 December 2026',
  buttonLabel: 'View the invoice',
  url: 'https://example.com/i/abc',
  preview: 'Invoice INV-0001 from Your business',
} satisfies InvoiceEmailProps
