import { Button } from '@react-email/button'
import { Section } from '@react-email/section'
import { Text } from '@react-email/text'
import { EmailLayout } from './email-layout'
import { footerText, joinText } from './render'
import { styles } from './theme'

export type LeadDigestGroup = {
  title: string
  count: number
  /** Handles shown in the email, at most 10. */
  handles: string[]
}

export type LeadDigestEmailProps = {
  businessName: string
  heading: string
  groups: LeadDigestGroup[]
  url: string
  preview: string
}

export function LeadDigestEmail({
  businessName,
  heading,
  groups,
  url,
  preview,
}: LeadDigestEmailProps) {
  return (
    <EmailLayout
      businessName={businessName}
      heading={heading}
      preview={preview}
    >
      {groups.map((group) => (
        <Section key={group.title} style={{ marginBottom: 16 }}>
          <Text style={styles.strong}>
            {group.title} ({group.count})
          </Text>
          {group.handles.map((handle) => (
            <Text key={handle} style={{ ...styles.line, margin: 0 }}>
              {handle}
            </Text>
          ))}
          {group.count > group.handles.length && (
            <Text style={styles.muted}>
              and {group.count - group.handles.length} more
            </Text>
          )}
        </Section>
      ))}
      <Section style={styles.buttonSection}>
        <Button href={url} style={styles.button}>
          Open today&apos;s leads
        </Button>
      </Section>
    </EmailLayout>
  )
}

export const leadDigestEmailText = ({
  businessName,
  heading,
  groups,
  url,
}: LeadDigestEmailProps) =>
  joinText([
    businessName,
    heading,
    ...groups.flatMap((group) => [
      `${group.title} (${group.count})`,
      ...group.handles,
      ...(group.count > group.handles.length
        ? [`and ${group.count - group.handles.length} more`]
        : []),
    ]),
    `Open today's leads ${url}`,
    ...footerText(businessName),
  ])

LeadDigestEmail.PreviewProps = {
  businessName: 'Your business',
  heading: '3 leads due today',
  groups: [
    { title: 'Send first message', count: 2, handles: ['studio_x', 'acme.co'] },
    { title: 'Follow up', count: 1, handles: ['jane.doe'] },
  ],
  url: 'https://example.test/admin/leads',
  preview: '3 leads due today',
} satisfies LeadDigestEmailProps
