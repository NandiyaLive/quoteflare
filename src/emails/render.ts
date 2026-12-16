import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const DOCTYPE =
  '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">'

/** Renders an email to HTML with the same doctype `@react-email/render` writes. */
export const renderEmailHtml = (element: ReactElement) =>
  DOCTYPE + renderToStaticMarkup(element)

/** The footer lines shared by every email's plain-text part. */
export const footerText = (businessName: string) => [
  `Sent by ${businessName}.`,
  'Powered by Quoteflare https://neranjana.me/projects/quoteflare',
]

/** Joins blocks with a blank line, the way the old text render laid them out. */
export const joinText = (blocks: string[]) => blocks.join('\n\n')

/** Splits a message into paragraphs on blank lines. */
export const paragraphsOf = (text: string) =>
  text.split(/\n{2,}/).filter((p) => p.trim())
