import { localToday } from '#/lib/leads'
import { and, asc, eq, gte, isNull, lte, not, sql, type SQL } from 'drizzle-orm'
import type { Db } from '#/db'
import { schema } from '#/db'
import { displayOf, moneyIn, moneyWithBase } from '#/lib/currencies'
import {
  QuoteEmail,
  quoteEmailText,
  type QuoteEmailProps,
} from '#/emails/quote-email'
import { renderEmailHtml } from '#/emails/render'
import { createId, createPublicToken } from '#/lib/id'
import type { JobMessage } from '#/jobs/messages'
import { sendEmail, type EmailMessage } from './email'
import { z } from 'zod'
import { addDays } from '#/lib/invoices'
import { formatLongDate } from '#/lib/format'
import { BILLING_LABELS } from '#/lib/services'
import { batch } from './invoices'
import { getQuote, logQuoteEvent, markQuoteSent } from './quotes'

const { emailLog } = schema

export type QuoteEmailDeps = {
  apiKey: string | undefined
  from: string
  origin: string
  fetcher?: typeof fetch
}

export async function buildQuoteEmail(
  props: QuoteEmailProps,
): Promise<Pick<EmailMessage, 'html' | 'text'>> {
  return {
    html: renderEmailHtml(<QuoteEmail {...props} />),
    text: quoteEmailText(props),
  }
}

type QuoteEmailType =
  | 'quote_confirmation'
  | 'quote_notification'
  | 'quote_link'
  | 'quote_response'
  | 'quote_reminder'

async function deliver(
  db: Db,
  deps: QuoteEmailDeps,
  quoteId: string,
  type: QuoteEmailType,
  message: EmailMessage,
): Promise<boolean> {
  const logId = createId()
  await db.insert(emailLog).values({
    id: logId,
    quoteId,
    type,
    toAddress: message.to,
    status: 'pending',
  })
  const sent = await sendEmail(deps.apiKey, message, logId, deps.fetcher)
  await db
    .update(emailLog)
    .set(
      sent.ok
        ? { status: 'sent', providerId: sent.id }
        : { status: 'failed', error: sent.error },
    )
    .where(eq(emailLog.id, logId))
  return sent.ok
}

/** True when a log row of this type for the quote did not fail. */
async function alreadyDelivered(
  db: Db,
  quoteId: string,
  type: QuoteEmailType,
): Promise<boolean> {
  const rows = await db
    .select({ id: emailLog.id })
    .from(emailLog)
    .where(
      and(
        eq(emailLog.quoteId, quoteId),
        eq(emailLog.type, type),
        not(eq(emailLog.status, 'failed')),
      ),
    )
    .limit(1)
  return rows.length > 0
}

/**
 * The consumer of a `quote-submitted` message. It emails the visitor a copy of
 * their request and the business a notice with a link to the admin page. An
 * email whose log row did not fail is skipped, so a message delivered twice
 * sends each email once, and a retry sends only the one that failed.
 *
 * The quote is already saved, so a failed send is recorded in the email log.
 * It then throws, after trying both emails, so the queue retries the message.
 */
export async function sendQuoteEmails(
  db: Db,
  deps: QuoteEmailDeps,
  quoteId: string,
): Promise<void> {
  const quote = await getQuote(db, quoteId)
  const settings = await db.query.settings.findFirst()
  if (!quote || !settings) return

  const label = quote.number ?? 'Quote request'
  const lines = (quote.breakdown?.lines ?? []).map((line) => ({
    description: line.name,
    quantity: line.quantity,
    amount: moneyIn(quote.currency, displayOf(quote))(line.amount),
  }))
  const total = moneyWithBase(quote.currency, displayOf(quote))(quote.total)
  const businessName = settings.businessName
  let failed = 0

  if (!(await alreadyDelivered(db, quote.id, 'quote_confirmation'))) {
    const ok = await deliver(db, deps, quote.id, 'quote_confirmation', {
      from: deps.from,
      to: quote.contactEmail,
      replyTo: settings.replyToEmail || settings.email || undefined,
      subject: `We received your quote request ${label}`,
      ...(await buildQuoteEmail({
        businessName,
        heading: label,
        intro: `Thanks, ${quote.contactName}. ${businessName} received your request and will reply by email.\n\nThis estimate may change when we review it.`,
        lines,
        total,
        preview: `We received your quote request ${label}`,
      })),
    })
    if (!ok) failed++
  }

  const notifyTo = settings.email.trim()
  if (
    notifyTo &&
    !(await alreadyDelivered(db, quote.id, 'quote_notification'))
  ) {
    const ok = await deliver(db, deps, quote.id, 'quote_notification', {
      from: deps.from,
      to: notifyTo,
      replyTo: quote.contactEmail,
      subject: `New quote request ${label} from ${quote.contactName}`.replace(
        /\s+/g,
        ' ',
      ),
      ...(await buildQuoteEmail({
        businessName,
        heading: label,
        intro: `${quote.contactName} (${quote.contactEmail}) sent a quote request.${quote.message ? `\n\n${quote.message}` : ''}`,
        lines,
        total,
        buttonLabel: 'Open the quote',
        url: `${deps.origin}/admin/quotes/${quote.id}`,
        preview: `New quote request ${label}`,
      })),
    })
    if (!ok) failed++
  }

  if (failed > 0) {
    throw new Error(`${failed} quote email(s) were not sent for ${quote.id}.`)
  }
}

export type SendQuoteResult =
  { ok: true; to: string; validUntil: string } | { ok: false; error: string }

/**
 * Emails the client a link to the public quote page. The quote becomes `sent`
 * only after Resend accepts the message, so a failed send changes nothing.
 */
export async function sendQuoteToClient(
  db: Db,
  deps: QuoteEmailDeps,
  quoteId: string,
  now: Date = new Date(),
): Promise<SendQuoteResult> {
  const quote = await getQuote(db, quoteId)
  if (!quote) return { ok: false, error: 'Quote not found.' }
  if (!['new', 'sent', 'expired'].includes(quote.status)) {
    return { ok: false, error: `A ${quote.status} quote cannot be sent.` }
  }
  if (!quote.breakdown || quote.breakdown.lines.length === 0) {
    return { ok: false, error: 'This quote has no items to send.' }
  }
  const to = quote.contactEmail.trim()
  if (!z.email().safeParse(to).success) {
    return { ok: false, error: 'This quote has no valid email address.' }
  }
  const settings = await db.query.settings.findFirst()
  if (!settings) {
    return { ok: false, error: 'Save your business details in settings first.' }
  }

  const today = localToday(now, settings.timeZone)
  // The token is final once stored, so reuse it when the quote was sent before.
  const token = quote.publicToken ?? createPublicToken()
  const label = quote.number ?? 'Quote'
  const lines = quote.breakdown.lines.map((line) => ({
    description: line.name,
    quantity: line.quantity,
    amount: moneyIn(quote.currency, displayOf(quote))(line.amount),
  }))
  const validUntil =
    quote.validUntilFixed && quote.validUntil
      ? quote.validUntil
      : addDays(today, settings.quoteValidityDays)
  if (validUntil < today) {
    return {
      ok: false,
      error:
        'The valid until date has passed. Edit the quote to change or clear it.',
    }
  }
  const businessName = settings.businessName

  await db
    .update(schema.quotes)
    .set({ publicToken: token })
    .where(
      and(eq(schema.quotes.id, quote.id), isNull(schema.quotes.publicToken)),
    )

  const logId = createId()
  await db.insert(emailLog).values({
    id: logId,
    quoteId: quote.id,
    type: 'quote_link',
    toAddress: to,
    status: 'pending',
  })
  const message: EmailMessage = {
    from: deps.from,
    to,
    replyTo: settings.replyToEmail || settings.email || undefined,
    subject: `Your quote ${label} from ${businessName}`.replace(/\s+/g, ' '),
    ...(await buildQuoteEmail({
      businessName,
      heading: label,
      intro: `Hi ${quote.contactName}, your quote is ready. It is valid until ${formatLongDate(validUntil)}. You can accept or decline it online.`,
      lines,
      total: moneyWithBase(quote.currency, displayOf(quote))(quote.total),
      buttonLabel: 'View the quote',
      url: `${deps.origin}/q/${token}`,
      preview: `Your quote ${label} from ${businessName}`,
    })),
  }
  const sent = await sendEmail(deps.apiKey, message, logId, deps.fetcher)
  if (!sent.ok) {
    await db
      .update(emailLog)
      .set({ status: 'failed', error: sent.error })
      .where(eq(emailLog.id, logId))
    return { ok: false, error: `The email was not sent. ${sent.error}` }
  }
  await db
    .update(emailLog)
    .set({ status: 'sent', providerId: sent.id })
    .where(eq(emailLog.id, logId))

  const marked = await markQuoteSent(
    db,
    quote.id,
    today,
    settings.quoteValidityDays,
  )
  if (!marked.ok) {
    return {
      ok: false,
      error: `The email was sent but the quote could not be marked as sent. ${marked.error}`,
    }
  }
  return { ok: true, to, validUntil: marked.validUntil }
}

/** Tells the business that the client accepted or declined. Never throws. */
export async function sendQuoteResponseEmail(
  db: Db,
  deps: QuoteEmailDeps,
  quoteId: string,
): Promise<void> {
  try {
    const quote = await getQuote(db, quoteId)
    const settings = await db.query.settings.findFirst()
    const to = settings?.email.trim()
    if (!quote || !settings || !to) return
    const label = quote.number ?? 'Quote'
    const verb = quote.status === 'accepted' ? 'accepted' : 'declined'
    const amount = moneyIn(quote.currency, displayOf(quote))
    const extras = quote.breakdown
      ? [...quote.breakdown.lines, ...quote.breakdown.recurring.lines].filter(
          (line) => line.extra,
        )
      : []
    const chose =
      extras.length === 0
        ? ''
        : ` with ${extras.length} optional ${extras.length === 1 ? 'extra' : 'extras'}`
    await deliver(db, deps, quote.id, 'quote_response', {
      from: deps.from,
      to,
      replyTo: quote.contactEmail,
      subject: `${quote.contactName} ${verb} quote ${label}`.replace(
        /\s+/g,
        ' ',
      ),
      ...(await buildQuoteEmail({
        businessName: settings.businessName,
        heading: `${label} ${verb}`,
        intro: `${quote.contactName} (${quote.contactEmail}) ${verb} the quote${chose}.`,
        lines: extras.map((line) => ({
          description:
            line.billing === 'one_time'
              ? line.name
              : `${line.name} (${BILLING_LABELS[line.billing].toLowerCase()})`,
          quantity: line.quantity,
          amount: amount(line.amount),
        })),
        total: moneyWithBase(quote.currency, displayOf(quote))(quote.total),
        buttonLabel: 'Open the quote',
        url: `${deps.origin}/admin/quotes/${quote.id}`,
        preview: `${quote.contactName} ${verb} quote ${label}`,
      })),
    })
  } catch (error) {
    console.error('quote response email failed', error)
  }
}

export const QUOTE_REMINDER_DAYS = 3

/**
 * Picks the sent quotes that lapse within `QUOTE_REMINDER_DAYS` and writes a
 * `pending` log row for each, in one batch. It returns one queue message per
 * row. Each sending of a quote gets one reminder: a log row that is not
 * `failed` and is newer than the quote's `sent_at` blocks another, even a
 * `pending` one from an interrupted run. Quotes whose reminder failed before go
 * after the rest, so failures that keep failing cannot take every slot of the
 * run.
 */
export async function queueQuoteReminders(
  db: Db,
  now: Date,
  limit: number,
): Promise<JobMessage[]> {
  const settings = await db.query.settings.findFirst()
  if (!settings?.sendReminders) return []

  const { quotes } = schema
  const today = localToday(now, settings.timeZone)
  const reminderSince = (status: SQL) =>
    sql`exists (select 1 from ${emailLog} where ${emailLog.quoteId} = ${quotes.id} and ${emailLog.type} = 'quote_reminder' and ${status} and ${emailLog.createdAt} >= ${quotes.sentAt})`
  const failedBefore = reminderSince(sql`${emailLog.status} = 'failed'`)
  const candidates = await db
    .select({
      id: quotes.id,
      contactEmail: quotes.contactEmail,
      publicToken: quotes.publicToken,
      sentAt: quotes.sentAt,
    })
    .from(quotes)
    .where(
      and(
        eq(quotes.status, 'sent'),
        gte(quotes.validUntil, today),
        lte(quotes.validUntil, addDays(today, QUOTE_REMINDER_DAYS)),
        not(reminderSince(sql`${emailLog.status} != 'failed'`)),
      ),
    )
    .orderBy(failedBefore, asc(quotes.validUntil), asc(quotes.id))

  const due = candidates
    .map((quote) => ({ quote, to: quote.contactEmail.trim() }))
    .filter(
      ({ quote, to }) =>
        quote.publicToken && quote.sentAt && z.email().safeParse(to).success,
    )
    .slice(0, limit)
    .map((entry) => ({ ...entry, logId: createId() }))
  if (due.length === 0) return []

  await batch(
    db,
    due.map(({ quote, to, logId }) =>
      db.insert(emailLog).values({
        id: logId,
        quoteId: quote.id,
        type: 'quote_reminder',
        toAddress: to,
        status: 'pending',
      }),
    ),
  )
  return due.map(({ logId }) => ({ type: 'quote-reminder', logId }))
}

/**
 * The consumer of a `quote-reminder` message. It sends the email its log row
 * stands for, with the row's ID as Resend's idempotency key, and does nothing
 * when the row is already `sent`. It marks the row `failed` and throws when
 * anything goes wrong, so the queue retries the message.
 */
export async function sendQuoteReminder(
  db: Db,
  deps: QuoteEmailDeps,
  logId: string,
): Promise<'sent' | 'skipped'> {
  const log = (
    await db.select().from(emailLog).where(eq(emailLog.id, logId)).limit(1)
  )[0]
  if (!log?.quoteId || log.type !== 'quote_reminder' || log.status === 'sent') {
    return 'skipped'
  }
  const quoteId = log.quoteId
  const fail = (error: string) =>
    db
      .update(emailLog)
      .set({ status: 'failed', error })
      .where(eq(emailLog.id, logId))

  try {
    const settings = await db.query.settings.findFirst()
    const quote = await getQuote(db, quoteId)
    if (!settings?.sendReminders || !quote?.publicToken) {
      await fail('Skipped: reminders are off or the quote has no link.')
      return 'skipped'
    }
    if (quote.status !== 'sent') {
      await fail(`Skipped: the quote is ${quote.status}.`)
      return 'skipped'
    }
    const label = quote.number ?? 'Quote'
    const validUntil = formatLongDate(quote.validUntil)
    const result = await sendEmail(
      deps.apiKey,
      {
        from: deps.from,
        to: log.toAddress,
        replyTo: settings.replyToEmail || settings.email || undefined,
        subject: `Reminder: quote ${label} is valid until ${validUntil}`,
        ...(await buildQuoteEmail({
          businessName: settings.businessName,
          heading: label,
          intro: `Hi ${quote.contactName}, your quote from ${settings.businessName} is valid until ${validUntil}. You can accept or decline it online.`,
          lines: [],
          total: moneyWithBase(quote.currency, displayOf(quote))(quote.total),
          buttonLabel: 'View the quote',
          url: `${deps.origin}/q/${quote.publicToken}`,
          preview: `Quote ${label} is valid until ${validUntil}`,
        })),
      },
      logId,
      deps.fetcher,
    )
    if (!result.ok) throw new Error(result.error)
    await batch(db, [
      db
        .update(emailLog)
        .set({ status: 'sent', providerId: result.id, error: null })
        .where(eq(emailLog.id, logId)),
      logQuoteEvent(db, quoteId, 'reminded'),
    ])
    return 'sent'
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error)).catch(
      () => undefined,
    )
    throw error
  }
}
