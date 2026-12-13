import { Button } from '@react-email/button'
import { Section } from '@react-email/section'
import { Text } from '@react-email/text'
import { EmailLayout } from './email-layout'
import { footerText, joinText, paragraphsOf } from './render'
import { styles } from './theme'

export type QuoteEmailLine = {
  description: string
  quantity: number
  amount: string
}

export type QuoteEmailProps = {
  businessName: string
  heading: string
  /** Blank lines split paragraphs. */
  intro: string
  lines: QuoteEmailLine[]
  total: string
  buttonLabel?: string
  url?: string
  preview: string
}

export function QuoteEmail({
  businessName,
  heading,
  intro,
  lines,
  total,
  buttonLabel,
  url,
  preview,
}: QuoteEmailProps) {
  const paragraphs = paragraphsOf(intro)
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
      {lines.map((line, i) => (
        <Text key={i} style={styles.line}>
          {line.description} x {line.quantity}: {line.amount}
        </Text>
      ))}
      <Text style={{ ...styles.strong, marginTop: 12 }}>Total: {total}</Text>
      {url && buttonLabel && (
        <Section style={styles.buttonSection}>
          <Button href={url} style={styles.button}>
            {buttonLabel}
          </Button>
        </Section>
      )}
      {url && buttonLabel && (
        <Text style={styles.note}>
          This link is private to you. Anyone you forward it to can view and
          respond to this quote.
        </Text>
      )}
    </EmailLayout>
  )
}

export const quoteEmailText = ({
  businessName,
  heading,
  intro,
  lines,
  total,
  buttonLabel,
  url,
}: QuoteEmailProps) =>
  joinText([
    businessName,
    heading,
    ...paragraphsOf(intro),
    ...lines.map(
      (line) => `${line.description} x ${line.quantity}: ${line.amount}`,
    ),
    `Total: ${total}`,
    ...(url && buttonLabel
      ? [
          `${buttonLabel} ${url}`,
          'This link is private to you. Anyone you forward it to can view and respond to this quote.',
        ]
      : []),
    ...footerText(businessName),
  ])

QuoteEmail.PreviewProps = {
  businessName: 'Your business',
  heading: 'Quote QUO-0001',
  intro: 'Thanks for your request. We will reply within two business days.',
  lines: [{ description: 'Logo design', quantity: 1, amount: 'USD 500.00' }],
  total: 'USD 550.00',
  preview: 'We received your quote request',
} satisfies QuoteEmailProps
