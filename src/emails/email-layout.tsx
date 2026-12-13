import type { ReactNode } from 'react'
import { Body } from '@react-email/body'
import { Container } from '@react-email/container'
import { Head } from '@react-email/head'
import { Html } from '@react-email/html'
import { Link } from '@react-email/link'
import { Preview } from '@react-email/preview'
import { Section } from '@react-email/section'
import { Text } from '@react-email/text'
import { styles } from './theme'

type EmailLayoutProps = {
  businessName: string
  preview: string
  heading: string
  children: ReactNode
}

export function EmailLayout({
  businessName,
  preview,
  heading,
  children,
}: EmailLayoutProps) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={styles.body}>
        <Container style={styles.container}>
          <Section style={styles.header}>
            <Text style={styles.business}>{businessName}</Text>
          </Section>
          <Section style={styles.main}>
            <Text style={styles.heading}>{heading}</Text>
            <Section style={styles.content}>{children}</Section>
          </Section>
          <Section style={styles.footer}>
            <Text style={styles.footerText}>Sent by {businessName}.</Text>
            <Text style={{ ...styles.footerText, marginTop: 4 }}>
              Powered by{' '}
              <Link
                href="https://neranjana.me/projects/quoteflare"
                style={styles.footerLink}
              >
                Quoteflare
              </Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  )
}
