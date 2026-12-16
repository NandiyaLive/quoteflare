import type { CSSProperties } from 'react'

/** Hex colours, because many mail clients do not support oklch. */
export const colors = {
  page: '#f4f4f5',
  card: '#ffffff',
  ink: '#111111',
  ink2: '#3f3f46',
  ink3: '#71717a',
  line: '#e4e4e7',
} as const

const fontFamily = 'Arial, Helvetica, sans-serif'

/**
 * Inline styles for the email templates. Mail clients ignore most external
 * CSS, and a Tailwind compiler costs too much CPU on a Worker.
 */
export const styles = {
  body: {
    backgroundColor: colors.page,
    margin: 0,
    padding: 0,
    fontFamily,
  },
  container: {
    maxWidth: 560,
    margin: '24px auto',
    borderRadius: 8,
    backgroundColor: colors.card,
  },
  header: { padding: '32px 32px 0' },
  main: { padding: '24px 32px 40px' },
  footer: { padding: '24px 32px', borderTop: `1px solid ${colors.line}` },
  business: {
    margin: 0,
    fontSize: 14,
    lineHeight: 1.4286,
    fontWeight: 700,
    color: colors.ink2,
  },
  heading: {
    margin: 0,
    fontSize: 28,
    lineHeight: '36px',
    fontWeight: 700,
    color: colors.ink,
  },
  content: { marginTop: 24 },
  paragraph: {
    margin: '0 0 16px',
    fontSize: 15,
    lineHeight: '24px',
    color: colors.ink2,
    whiteSpace: 'pre-line',
  },
  line: {
    margin: '0 0 4px',
    fontSize: 15,
    lineHeight: '24px',
    color: colors.ink2,
    whiteSpace: 'pre-line',
  },
  strong: {
    margin: 0,
    fontSize: 15,
    lineHeight: '24px',
    fontWeight: 700,
    color: colors.ink,
  },
  muted: {
    margin: 0,
    fontSize: 13,
    lineHeight: '20px',
    color: colors.ink3,
  },
  note: {
    margin: '16px 0 0',
    fontSize: 13,
    lineHeight: '20px',
    color: colors.ink2,
  },
  buttonSection: { marginTop: 24 },
  button: {
    display: 'inline-block',
    padding: '12px 20px',
    borderRadius: 6,
    backgroundColor: colors.ink,
    color: '#ffffff',
    fontSize: 15,
    textDecoration: 'none',
  },
  footerText: {
    margin: 0,
    fontSize: 12,
    lineHeight: '16px',
    color: colors.ink3,
  },
  footerLink: { color: colors.ink3, textDecoration: 'none' },
} satisfies Record<string, CSSProperties>
