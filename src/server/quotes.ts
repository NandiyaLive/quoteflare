import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'
import type { Db } from '#/db'
import { schema } from '#/db'
import type { QuoteEventType, RecurringInterval } from '#/db/schema'
import { priceSelections } from '#/lib/calculator'
import { displayOf, type DisplayCurrency } from '#/lib/currencies'
import { formatMinor, minorToDecimal } from '#/lib/decimal'
import { addDays } from '#/lib/invoices'
import { localToday } from '#/lib/leads'
import { DEFAULT_TIME_ZONE } from '#/lib/settings'
import { createId, createPublicToken, isPublicToken } from '#/lib/id'
import {
  totalsFor,
  type PricedLine,
  type PricingBreakdown,
} from '#/lib/pricing'
import type { RecurringFormValues } from '#/lib/recurring'
import {
  applyChosenExtras,
  buildQuoteBreakdown,
  EDITABLE_QUOTE_STATUSES,
  INVOICEABLE_QUOTE_STATUSES,
  type QuoteCreateForLeadInput,
  type QuoteDocumentInput,
  type QuoteEditInput,
  type QuoteLinesEditInput,
  type QuoteText,
  PUBLIC_QUOTE_STATUSES,
  SENDABLE_QUOTE_STATUSES,
  convertedInvoiceItems,
  quoteRecurringItems,
  quoteSections,
  type QuoteRequest,
  type QuoteSections,
  type QuoteStatusFilter,
  withoutChosenExtras,
} from '#/lib/quotes'
import { loadCalculatorCatalog } from './calculator'
import { listActiveClients } from './clients'
import { planLeadWin } from './leads'
import { listServices } from './services'
import {
  batch,
  incrementInvoiceNumber,
  invoiceNumberSql,
  isDuplicateNumber,
  logInvoiceEvent,
  rowCount,
} from './invoices'

const { quotes, quoteEvents, invoices, invoiceItems, clients, settings } =
  schema

// Returns an unexecuted insert so callers can add it to a batch or await it.
export const logQuoteEvent = (
  db: Db,
  quoteId: string,
  type: QuoteEventType,
  detail = '',
) => db.insert(quoteEvents).values({ quoteId, type, detail })

export const listQuoteEvents = (db: Db, quoteId: string) =>
  db
    .select()
    .from(quoteEvents)
    .where(eq(quoteEvents.quoteId, quoteId))
    .orderBy(desc(quoteEvents.createdAt), desc(quoteEvents.id))

// Reads and increments the same row inside one batch, so two requests cannot
// receive the same number. Without a settings row the number stays null.
const quoteNumberSql = sql<string>`(select 'QUO-' || printf('%04d', ${settings.nextQuoteNumber}) from ${settings} where ${settings.id} = 'main')`

export type SubmitQuoteResult =
  { ok: true; id: string } | { ok: false; error: string }

export async function submitQuote(
  db: Db,
  request: QuoteRequest,
  verifyHuman: () => Promise<boolean>,
  onCreated?: (id: string) => Promise<void>,
): Promise<SubmitQuoteResult> {
  // A filled honeypot means a bot. Answer as if it worked, so it learns nothing.
  if (request.website?.trim()) return { ok: true, id: createId() }

  if (!(await verifyHuman())) {
    return { ok: false, error: 'The spam check failed. Please try again.' }
  }

  const catalog = await loadCalculatorCatalog(db)
  const priced = priceSelections(catalog, request.selections)
  if (!priced.ok) {
    return {
      ok: false,
      error:
        priced.reason === 'requires'
          ? priced.error
          : 'Some of your selections are no longer valid. Reload and try again.',
    }
  }
  const { breakdown, selections: requested } = priced
  const duplicate = await findRecentDuplicate(db, request.email, requested)
  if (duplicate) return { ok: true, id: duplicate }

  // Keep the rate the visitor saw. A currency that is no longer approved falls
  // back to the base currency.
  const displayRate =
    request.displayCurrency && request.displayCurrency !== catalog.currency
      ? catalog.rates[request.displayCurrency]
      : undefined

  const id = createId()
  await batch(db, [
    db.insert(quotes).values({
      id,
      number: quoteNumberSql,
      contactName: request.name,
      contactEmail: request.email,
      contactPhone: request.phone,
      message: request.message,
      selection: requested,
      breakdown,
      taxRateBps: catalog.taxRateBps,
      currency: catalog.currency,
      displayCurrency: displayRate ? request.displayCurrency : null,
      displayRate: displayRate ?? null,
      total: breakdown.total,
    }),
    db
      .update(settings)
      .set({ nextQuoteNumber: sql`${settings.nextQuoteNumber} + 1` })
      .where(eq(settings.id, 'main')),
    logQuoteEvent(db, id, 'received'),
  ])
  await onCreated?.(id)
  return { ok: true, id }
}

/** The quote columns the admin writes, apart from the priced lines. */
const documentFields = (input: QuoteDocumentInput) => ({
  contactName: input.name,
  contactEmail: input.email,
  contactCompany: input.company,
  projectTitle: input.projectTitle,
  projectSubtitle: input.projectSubtitle,
  intro: input.intro,
  terms: input.terms,
  sections: input.sections,
  adminNote: input.adminNote,
})

type BusinessRow = {
  businessName: string
  email: string
  phone: string
  address: string
  signerName: string
  logoKey: string | null
}

/** The business details the quote layout draws. Empty without a settings row. */
export const quoteBusiness = (row: BusinessRow | undefined) => ({
  name: row?.businessName.trim() ?? '',
  email: row?.email ?? '',
  phone: row?.phone ?? '',
  address: row?.address ?? '',
  signerName: row?.signerName ?? '',
  logoKey: row?.logoKey ?? null,
})

export async function loadQuoteEditorContext(db: Db) {
  const [clients, services, row] = await Promise.all([
    listActiveClients(db),
    listServices(db, 'active'),
    db.query.settings.findFirst(),
  ])
  return {
    clients: clients.map((c) => ({
      id: c.id,
      name: c.name,
      company: c.company,
      email: c.email,
    })),
    services: services.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      unitPrice: s.unitPrice,
      minQuantity: s.minQuantity,
      billing: s.billing,
      taxable: s.taxable,
    })),
    business: quoteBusiness(row),
    taxRateBps: row?.taxRateBps ?? 0,
    currency: row?.currency ?? 'USD',
    quoteValidityDays: row?.quoteValidityDays ?? 30,
    defaultTerms: row?.quoteTerms ?? '',
  }
}

export type QuoteEditorContext = Awaited<
  ReturnType<typeof loadQuoteEditorContext>
>

export type CreateQuoteResult =
  { ok: true; id: string } | { ok: false; error: string }

/**
 * Stores a quote the admin wrote. It starts as `new`, like a calculator
 * request, so the admin reviews it and sends it from the detail page.
 */
export async function createQuote(
  db: Db,
  input: QuoteCreateForLeadInput,
  now = new Date(),
): Promise<CreateQuoteResult> {
  const business = await db.query.settings.findFirst()
  if (!business) {
    return {
      ok: false,
      error: 'Save your business details in settings before creating quotes.',
    }
  }
  // A quote for a lead also wins the lead. Check that first so a lead that
  // cannot be won does not leave a quote behind.
  const win = input.leadId ? await planLeadWin(db, input.leadId, now) : null
  if (win && !win.ok) return win
  const breakdown = buildQuoteBreakdown(
    input.items,
    input.discount,
    business.taxRateBps,
  )
  const id = createId()
  await batch(db, [
    db.insert(quotes).values({
      id,
      number: quoteNumberSql,
      ...documentFields(input),
      validUntil: input.validUntil || null,
      validUntilFixed: input.validUntil !== '',
      selection: [],
      breakdown,
      taxRateBps: business.taxRateBps,
      currency: business.currency,
      total: breakdown.total,
      source: 'admin',
    }),
    db
      .update(settings)
      .set({ nextQuoteNumber: sql`${settings.nextQuoteNumber} + 1` })
      .where(eq(settings.id, 'main')),
    logQuoteEvent(db, id, 'created'),
    ...(win ? win.statements(id) : []),
  ])
  return { ok: true, id }
}

/**
 * A new unsent admin quote with every field, toggle and item of the source.
 * The link, dates, status and views start again.
 */
export async function duplicateQuote(
  db: Db,
  id: string,
): Promise<CreateQuoteResult> {
  const source = await getQuote(db, id)
  if (!source) return { ok: false, error: 'Quote not found.' }
  if (!source.breakdown) {
    return { ok: false, error: 'This quote has no stored items to copy.' }
  }
  const business = await db.query.settings.findFirst()
  if (!business) {
    return {
      ok: false,
      error: 'Save your business details in settings before creating quotes.',
    }
  }
  const copyId = createId()
  // A copy of an accepted quote offers every optional extra again.
  const breakdown = withoutChosenExtras(
    source.breakdown,
    source.taxRateBps ?? business.taxRateBps,
  )
  await batch(db, [
    db.insert(quotes).values({
      id: copyId,
      number: quoteNumberSql,
      contactName: source.contactName,
      contactEmail: source.contactEmail,
      contactCompany: source.contactCompany,
      contactPhone: source.contactPhone,
      message: source.message,
      projectTitle: source.projectTitle,
      projectSubtitle: source.projectSubtitle,
      intro: source.intro,
      terms: source.terms,
      sections: source.sections,
      selection: source.selection,
      breakdown,
      taxRateBps: source.taxRateBps,
      adminNote: source.adminNote,
      currency: source.currency,
      displayCurrency: source.displayCurrency,
      displayRate: source.displayRate,
      total: breakdown.total,
      source: 'admin',
    }),
    db
      .update(settings)
      .set({ nextQuoteNumber: sql`${settings.nextQuoteNumber} + 1` })
      .where(eq(settings.id, 'main')),
    logQuoteEvent(
      db,
      copyId,
      'created',
      source.number ? `Copied from ${source.number}` : 'Copied from a quote',
    ),
  ])
  return { ok: true, id: copyId }
}

export async function listQuotes(db: Db, status: QuoteStatusFilter) {
  return db
    .select()
    .from(quotes)
    .where(status === 'all' ? undefined : eq(quotes.status, status))
    .orderBy(desc(quotes.createdAt), desc(quotes.id))
}

export type QuoteRow = Awaited<ReturnType<typeof listQuotes>>[number]

export async function getQuote(db: Db, id: string) {
  return (await db.select().from(quotes).where(eq(quotes.id, id)).limit(1))[0]
}

export async function setQuoteStatus(
  db: Db,
  id: string,
  status: 'new' | 'dismissed',
): Promise<boolean> {
  const current = await getQuote(db, id)
  if (!current || current.status === 'converted') return false
  if (current.status === status) return true
  await batch(db, [
    db.update(quotes).set({ status }).where(eq(quotes.id, id)),
    logQuoteEvent(db, id, status === 'new' ? 'reopened' : 'dismissed'),
  ])
  return true
}

/**
 * Brings a dismissed quote back as `new`. Other statuses stay as they are,
 * so a sent link or a client's answer is never undone.
 */
export async function reopenQuote(
  db: Db,
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const quote = await getQuote(db, id)
  if (!quote) return { ok: false, error: 'Quote not found.' }
  if (quote.status !== 'dismissed') {
    return { ok: false, error: 'Only a dismissed quote can be reopened.' }
  }
  await setQuoteStatus(db, id, 'new')
  return { ok: true }
}

export type ConvertQuoteResult =
  | { ok: true; invoiceId: string; created: boolean }
  | { ok: false; error: string }

export async function getQuoteInvoice(db: Db, quoteId: string) {
  return (
    await db
      .select({ id: invoices.id, number: invoices.number })
      .from(invoices)
      .where(eq(invoices.sourceQuoteId, quoteId))
      .limit(1)
  )[0]
}

export async function convertQuoteToInvoice(
  db: Db,
  quoteId: string,
  today: string,
  advancePercent?: number | null,
): Promise<ConvertQuoteResult> {
  const quote = await getQuote(db, quoteId)
  if (!quote) return { ok: false, error: 'Quote not found.' }

  const existing = await getQuoteInvoice(db, quoteId)
  if (existing) return { ok: true, invoiceId: existing.id, created: false }

  if (quote.status === 'dismissed') {
    return { ok: false, error: 'Reopen this quote before creating an invoice.' }
  }
  // The batch below only moves an invoiceable quote to `converted`. Without
  // this check a declined quote would get an invoice and keep its status.
  if (
    !(INVOICEABLE_QUOTE_STATUSES as readonly string[]).includes(quote.status)
  ) {
    return {
      ok: false,
      error: `A ${quote.status} quote cannot be turned into an invoice.`,
    }
  }
  if (!quote.breakdown || quote.breakdown.lines.length === 0) {
    return {
      ok: false,
      error: 'This quote has no one-time items to invoice.',
    }
  }
  const business = await db.query.settings.findFirst()
  if (!business) {
    return {
      ok: false,
      error: 'Save your business details in settings before creating invoices.',
    }
  }

  const matches = await db
    .select()
    .from(clients)
    .where(sql`lower(${clients.email}) = lower(${quote.contactEmail})`)
    .orderBy(asc(clients.archived), asc(clients.id))
  const client = matches[0]
  if (client?.archived) {
    return {
      ok: false,
      error: `${client.name} is archived. Restore the client before creating an invoice.`,
    }
  }

  const clientId = client?.id ?? createId()
  const invoiceId = createId()
  const items = convertedInvoiceItems(quote.breakdown)
  const number = invoiceNumberSql(today)

  // The quote's phone goes to a new client, or to a client that has none. A
  // phone the client already has is kept.
  const phone = quote.contactPhone.trim()

  try {
    await batch(db, [
      ...(client
        ? []
        : [
            db.insert(clients).values({
              id: clientId,
              name: quote.contactName,
              email: quote.contactEmail,
              phone,
            }),
          ]),
      ...(client && phone && !client.phone.trim()
        ? [
            db
              .update(clients)
              .set({ phone })
              .where(and(eq(clients.id, client.id), eq(clients.phone, ''))),
          ]
        : []),
      db.insert(invoices).values({
        id: invoiceId,
        number,
        clientId,
        sourceQuoteId: quoteId,
        advanceBps: advancePercent ? advancePercent * 100 : null,
        issueDate: today,
        dueDate: addDays(today, business.paymentTermDays),
        currency: quote.currency,
        displayCurrency: quote.displayCurrency,
        displayRate: quote.displayRate,
        // The rate the quote was priced at, so the invoice total matches.
        // Quotes from before the rate was stored take the current one.
        taxRateBps: quote.taxRateBps ?? business.taxRateBps,
        // Already capped at the subtotal.
        discount: quote.breakdown.discountAmount,
      }),
      ...items.map((item, index) =>
        db.insert(invoiceItems).values({
          invoiceId,
          description: item.description,
          details: item.details,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          sortOrder: index,
          taxable: item.taxable,
        }),
      ),
      incrementInvoiceNumber(db),
      logInvoiceEvent(
        db,
        invoiceId,
        'created',
        quote.number ? `From quote ${quote.number}` : 'From a quote',
      ),
      logQuoteEvent(db, quoteId, 'converted'),
      db
        .update(quotes)
        .set({ status: 'converted' })
        .where(
          and(
            eq(quotes.id, quoteId),
            inArray(quotes.status, [...INVOICEABLE_QUOTE_STATUSES]),
          ),
        ),
    ])
  } catch (error) {
    if (isDuplicateNumber(error)) {
      return {
        ok: false,
        error:
          'That invoice number is already used. Raise the next invoice number in settings.',
      }
    }
    if (
      String((error as { cause?: unknown })?.cause ?? error).includes(
        'invoices.source_quote_id',
      )
    ) {
      const winner = await getQuoteInvoice(db, quoteId)
      if (winner) return { ok: true, invoiceId: winner.id, created: false }
    }
    throw error
  }
  return { ok: true, invoiceId, created: true }
}

export type QuoteSchedulePrefill = {
  quoteId: string
  contactName: string
  contactEmail: string
  clientMissing: boolean
  values: RecurringFormValues
}

export async function getQuoteSchedulePrefill(
  db: Db,
  quoteId: string,
  interval: RecurringInterval,
  today: string,
): Promise<QuoteSchedulePrefill | null> {
  const quote = await getQuote(db, quoteId)
  if (!quote?.breakdown) return null
  const items = quoteRecurringItems(quote.breakdown, interval)
  if (items.length === 0) return null

  const client = (
    await db
      .select({ id: clients.id })
      .from(clients)
      .where(
        and(
          sql`lower(${clients.email}) = lower(${quote.contactEmail})`,
          eq(clients.archived, false),
        ),
      )
      .orderBy(asc(clients.id))
      .limit(1)
  )[0]

  return {
    quoteId,
    contactName: quote.contactName,
    contactEmail: quote.contactEmail,
    clientMissing: !client,
    values: {
      clientId: client?.id ?? '',
      interval,
      nextRunDate: today,
      autoSend: false,
      items: items.map((item) => ({
        description: item.description,
        quantity: String(item.quantity),
        unitPrice: minorToDecimal(item.unitPrice),
        taxable: item.taxable,
      })),
    },
  }
}

export type MarkSentResult =
  { ok: true; token: string; validUntil: string } | { ok: false; error: string }

/**
 * Opens the quote to the client: it gets a public token, a validity date and
 * the `sent` status. A date the owner chose is kept. Otherwise the quote is
 * valid for `validityDays` from `today`. Call it after the email left, so a
 * failed send changes nothing.
 */
export async function markQuoteSent(
  db: Db,
  quoteId: string,
  today: string,
  validityDays: number,
): Promise<MarkSentResult> {
  const token = createPublicToken()
  const counted = addDays(today, validityDays)
  const [row] = await db
    .update(quotes)
    .set({
      status: 'sent',
      publicToken: sql`coalesce(${quotes.publicToken}, ${token})`,
      validUntil: sql`case when ${quotes.validUntilFixed} then ${quotes.validUntil} else ${counted} end`,
      sentAt: new Date().toISOString(),
      respondedAt: null,
    })
    .where(
      and(
        eq(quotes.id, quoteId),
        inArray(quotes.status, [...SENDABLE_QUOTE_STATUSES]),
      ),
    )
    .returning({ token: quotes.publicToken, validUntil: quotes.validUntil })
  if (!row?.token || !row.validUntil) {
    return { ok: false, error: 'This quote can no longer be sent.' }
  }
  const { token: publicToken, validUntil } = row
  await logQuoteEvent(db, quoteId, 'sent', `Valid until ${validUntil}`)
  return { ok: true, token: publicToken, validUntil }
}

export type PublicQuote = {
  quote: {
    number: string | null
    status: (typeof PUBLIC_QUOTE_STATUSES)[number]
    /**
     * Fingerprint of the quote as the client sees it: these fields apart from
     * the status, the contact name and the breakdown. An answer sends it back,
     * so the client cannot accept a version they never saw.
     */
    version: string
    /**
     * When the quote was sent, or created for a quote sent before dates were
     * kept. Null when the date is hidden.
     */
    sentAt: string | null
    /** `sentAt` as a `YYYY-MM-DD` date in the business time zone. */
    date: string | null
    validUntil: string | null
    taxRateBps: number
    currency: string
    display: DisplayCurrency | null
    total: number
    clientEmail: string
    clientCompany: string
    projectTitle: string
    projectSubtitle: string
    intro: string
    terms: string
    sections: QuoteSections
    /**
     * The rate the page prices the optional extras at while the client ticks
     * them. It is sent even when the tax row is hidden, because the subtotal,
     * discount and total already give the tax away. Null when the page shows
     * no optional extras.
     */
    extrasTaxRateBps: number | null
  }
  contactName: string
  breakdown: PricingBreakdown
  business: ReturnType<typeof quoteBusiness>
  /**
   * The public token of the invoice made from a converted quote. Null until
   * that invoice is sent, and again once it is void.
   */
  invoiceToken: string | null
}

const isLapsed = (
  quote: { status: string; validUntil: string | null },
  today: string,
) =>
  quote.status === 'sent' &&
  quote.validUntil !== null &&
  quote.validUntil < today

type PublicQuoteRow = typeof quotes.$inferSelect & {
  // The JSON columns as stored, so an answer can check they did not change.
  breakdownJson: string | null
  sectionsJson: string | null
}

const findPublicQuoteRow = async (
  db: Db,
  token: string,
): Promise<PublicQuoteRow | undefined> =>
  (
    await db
      .select({
        ...getTableColumns(quotes),
        breakdownJson: sql<string | null>`${quotes.breakdown}`,
        sectionsJson: sql<string | null>`${quotes.sections}`,
      })
      .from(quotes)
      .where(
        and(
          eq(quotes.publicToken, token),
          inArray(quotes.status, [...PUBLIC_QUOTE_STATUSES]),
        ),
      )
      .limit(1)
  )[0]

const withoutDetails = (lines: PricedLine[]) =>
  lines.map((line) => {
    const copy = { ...line }
    delete copy.details
    return copy
  })

const ANSWERED_STATUSES: readonly string[] = ['accepted', 'converted']

// A quote keeps the rate it was priced at. Older ones take the current one.
const quoteRateOr = (
  quote: { taxRateBps: number | null },
  current: number | undefined,
) => quote.taxRateBps ?? current ?? 0

/**
 * What the public page receives. A part the quote's toggles hide is left out
 * here rather than only when the page renders, so it never reaches the client.
 */
async function toPublicQuote(
  quote: typeof quotes.$inferSelect & { breakdown: PricingBreakdown },
  businessRow:
    (BusinessRow & { taxRateBps: number; timeZone: string }) | undefined,
  today: string,
): Promise<Omit<PublicQuote, 'invoiceToken'>> {
  const sections = quoteSections(quote.sections)
  const business = quoteBusiness(businessRow)
  const lines = (items: PricedLine[]) =>
    sections.itemDetails ? items : withoutDetails(items)
  const { breakdown } = quote
  // Once answered, the extras the client did not choose are no longer on offer.
  const optional =
    sections.optionalExtras && !ANSWERED_STATUSES.includes(quote.status)
      ? lines(breakdown.optional ?? [])
      : []
  const content = {
    number: quote.number,
    sentAt: sections.date ? (quote.sentAt ?? quote.createdAt) : null,
    validUntil: sections.validUntil ? quote.validUntil : null,
    taxRateBps: sections.tax ? quoteRateOr(quote, businessRow?.taxRateBps) : 0,
    currency: quote.currency,
    display: displayOf(quote),
    total: quote.total,
    clientEmail: sections.clientEmail ? quote.contactEmail : '',
    clientCompany: sections.clientCompany ? quote.contactCompany : '',
    projectTitle: sections.project ? quote.projectTitle : '',
    projectSubtitle: sections.project ? quote.projectSubtitle : '',
    intro: sections.intro ? quote.intro : '',
    terms: sections.terms ? quote.terms : '',
    sections,
    extrasTaxRateBps:
      optional.length > 0 ? quoteRateOr(quote, businessRow?.taxRateBps) : null,
  }
  const publicBreakdown: PricingBreakdown = {
    ...breakdown,
    lines: lines(breakdown.lines),
    // The tax row is the only place the page shows the tax amount.
    taxAmount: sections.tax ? breakdown.taxAmount : 0,
    recurring: {
      ...breakdown.recurring,
      lines: lines(breakdown.recurring.lines),
      taxAmount: sections.tax ? breakdown.recurring.taxAmount : 0,
    },
    optional,
  }
  const publicBusiness = {
    ...business,
    email: sections.businessEmail ? business.email : '',
    phone: sections.businessPhone ? business.phone : '',
    address: sections.businessAddress ? business.address : '',
    signerName: sections.signature ? business.signerName : '',
    logoKey: sections.logo ? business.logoKey : null,
  }
  return {
    quote: {
      ...content,
      // The day the document is dated, in the business time zone.
      date:
        content.sentAt &&
        localToday(
          new Date(content.sentAt),
          businessRow?.timeZone ?? DEFAULT_TIME_ZONE,
        ),
      // The daily job flips lapsed quotes to `expired`; until it runs, the
      // page must not let the client accept one.
      status: isLapsed(quote, today)
        ? 'expired'
        : (quote.status as PublicQuote['quote']['status']),
      version: await quoteVersion({
        content,
        contactName: quote.contactName,
        breakdown: publicBreakdown,
      }),
    },
    contactName: quote.contactName,
    breakdown: publicBreakdown,
    business: publicBusiness,
  }
}

/** SHA-256 of the quote as the client sees it, business details aside. */
async function quoteVersion(seen: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(seen)),
  )
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

export async function getPublicQuote(
  db: Db,
  token: string,
  today: string,
): Promise<PublicQuote | null> {
  if (!isPublicToken(token)) return null
  const quote = await findPublicQuoteRow(db, token)
  if (!quote?.breakdown) return null
  const view = await toPublicQuote(
    { ...quote, breakdown: quote.breakdown },
    await db.query.settings.findFirst(),
    today,
  )
  return {
    ...view,
    invoiceToken:
      quote.status === 'converted'
        ? await publicInvoiceToken(db, quote.id)
        : null,
  }
}

const publicInvoiceToken = async (db: Db, quoteId: string) =>
  (
    await db
      .select({ token: schema.invoices.publicToken })
      .from(schema.invoices)
      .where(
        and(
          eq(schema.invoices.sourceQuoteId, quoteId),
          inArray(schema.invoices.status, ['sent', 'overdue', 'paid']),
        ),
      )
      .limit(1)
  )[0]?.token ?? null

export type RespondResult =
  | { ok: true; id: string; status: 'accepted' | 'declined' }
  | { ok: false; error: string; changed?: true }

const QUOTE_CHANGED = {
  ok: false,
  error:
    'This quote changed after you opened it. Check the updated quote and answer again.',
  changed: true,
} as const

// Why a quote that is no longer `sent` and valid cannot take an answer.
const closedQuoteError = (
  quote: { status: string; validUntil: string | null },
  today: string,
): RespondResult | null => {
  if (quote.status === 'expired' || isLapsed(quote, today)) {
    return { ok: false, error: 'This quote has expired. Ask us for a new one.' }
  }
  if (quote.status !== 'sent') {
    return { ok: false, error: 'This quote has already been answered.' }
  }
  return null
}

const UNKNOWN_EXTRAS = {
  ok: false,
  error: 'Those optional extras are not on this quote.',
} as const

/**
 * Records the client's answer. `version` is what the public page showed. An
 * answer to an older version is refused, so a client cannot accept a price or
 * terms that changed while the page was open.
 *
 * `optionalIds` are the optional lines the client ticked. Only an acceptance
 * takes them: they move into the priced lines and the total changes with
 * them, in the same write that records the answer.
 */
export async function respondToQuote(
  db: Db,
  token: string,
  response: 'accepted' | 'declined',
  today: string,
  version: string,
  optionalIds: readonly string[] = [],
): Promise<RespondResult> {
  const notFound = { ok: false, error: 'Quote not found.' } as const
  if (!isPublicToken(token)) return notFound
  if (response === 'declined' && optionalIds.length > 0) return UNKNOWN_EXTRAS
  const quote = await findPublicQuoteRow(db, token)
  if (!quote?.breakdown) return notFound
  const closed = closedQuoteError(quote, today)
  if (closed) return closed
  const businessRow = await db.query.settings.findFirst()
  const current = await toPublicQuote(
    { ...quote, breakdown: quote.breakdown },
    businessRow,
    today,
  )
  if (current.quote.version !== version) return QUOTE_CHANGED

  // Only the extras the page showed can be chosen, so none when the quote
  // hides them.
  const shown = new Set(
    (current.breakdown.optional ?? []).map((line) => line.serviceId),
  )
  if (optionalIds.some((id) => !shown.has(id))) return UNKNOWN_EXTRAS
  const breakdown = applyChosenExtras(
    quote.breakdown,
    optionalIds,
    quoteRateOr(quote, businessRow?.taxRateBps),
  )
  if (!breakdown) return UNKNOWN_EXTRAS
  const chosen = breakdown !== quote.breakdown

  // The version was checked against the row read above. The update only
  // applies if the columns behind it still hold the same values, so an edit
  // that lands in between is refused too.
  const same = (column: SQLiteColumn, value: unknown) =>
    sql`${column} is ${value}`
  const [updated] = await db
    .update(quotes)
    .set({
      status: response,
      respondedAt: new Date().toISOString(),
      ...(chosen && { breakdown, total: breakdown.total }),
    })
    .where(
      and(
        eq(quotes.id, quote.id),
        eq(quotes.publicToken, token),
        eq(quotes.status, 'sent'),
        or(isNull(quotes.validUntil), gte(quotes.validUntil, today)),
        same(quotes.number, quote.number),
        same(quotes.contactName, quote.contactName),
        same(quotes.contactEmail, quote.contactEmail),
        same(quotes.contactCompany, quote.contactCompany),
        same(quotes.projectTitle, quote.projectTitle),
        same(quotes.projectSubtitle, quote.projectSubtitle),
        same(quotes.intro, quote.intro),
        same(quotes.terms, quote.terms),
        same(quotes.sections, quote.sectionsJson),
        same(quotes.breakdown, quote.breakdownJson),
        same(quotes.taxRateBps, quote.taxRateBps),
        same(quotes.currency, quote.currency),
        same(quotes.displayCurrency, quote.displayCurrency),
        same(quotes.displayRate, quote.displayRate),
        same(quotes.total, quote.total),
        same(quotes.sentAt, quote.sentAt),
        same(quotes.validUntil, quote.validUntil),
      ),
    )
    .returning({ id: quotes.id })
  if (updated) {
    await logQuoteEvent(
      db,
      updated.id,
      response,
      chosen ? chosenExtrasDetail(quote, breakdown) : '',
    )
    return { ok: true, id: updated.id, status: response }
  }

  const fresh = await findPublicQuoteRow(db, token)
  if (!fresh) return notFound
  return closedQuoteError(fresh, today) ?? QUOTE_CHANGED
}

/** The timeline detail of an acceptance with optional extras. */
const chosenExtrasDetail = (
  quote: { total: number; currency: string },
  breakdown: PricingBreakdown,
) => {
  const names = [...breakdown.lines, ...breakdown.recurring.lines]
    .filter((line) => line.extra)
    .map((line) => line.name)
  const total =
    breakdown.total === quote.total
      ? ''
      : `. Total ${formatMinor(quote.total, quote.currency)} to ${formatMinor(breakdown.total, quote.currency)}`
  return `With optional extras: ${names.join(', ')}${total}`
}

/**
 * One D1 batch whatever the number of quotes: the events are copied from the
 * same rows the update then changes, so the cron's query count stays fixed.
 */
export async function expireQuotes(db: Db, today: string): Promise<number> {
  const lapsed = and(eq(quotes.status, 'sent'), lt(quotes.validUntil, today))
  const [, expired] = await batch(db, [
    db
      .insert(quoteEvents)
      .select(
        sql`select lower(hex(randomblob(12))), ${quotes.id}, 'expired', '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') from ${quotes} where ${lapsed}`,
      ),
    db
      .update(quotes)
      .set({ status: 'expired' })
      .where(lapsed)
      .returning({ id: quotes.id }),
  ])
  return rowCount(expired)
}

export type SaveQuoteEditResult = { ok: true } | { ok: false; error: string }

async function findEditableQuote(db: Db, id: string) {
  const fail = (error: string) => ({ ok: false as const, error })
  const quote = await getQuote(db, id)
  if (!quote) return fail('Quote not found.')
  if (!(EDITABLE_QUOTE_STATUSES as readonly string[]).includes(quote.status)) {
    return fail(`A ${quote.status} quote cannot be edited.`)
  }
  if (await getQuoteInvoice(db, id)) {
    return fail('This quote already has an invoice.')
  }
  const { breakdown } = quote
  if (!breakdown) return fail('This quote has no items to edit.')
  return { ok: true as const, quote, breakdown }
}

/** The quote columns behind the text fields. A field left out is not written. */
const textColumns = (text: QuoteText) => ({
  ...(text.company !== undefined && { contactCompany: text.company }),
  ...(text.projectTitle !== undefined && { projectTitle: text.projectTitle }),
  ...(text.projectSubtitle !== undefined && {
    projectSubtitle: text.projectSubtitle,
  }),
  ...(text.intro !== undefined && { intro: text.intro }),
  ...(text.terms !== undefined && { terms: text.terms }),
})

/**
 * Changes the admin note and the text fields given, so the priced lines stay
 * exactly as they were.
 */
export async function saveQuoteNote(
  db: Db,
  id: string,
  adminNote: string,
  text: QuoteText = {},
): Promise<SaveQuoteEditResult> {
  const found = await findEditableQuote(db, id)
  if (!found.ok) return found
  await batch(db, [
    db
      .update(quotes)
      .set({ adminNote, ...textColumns(text) })
      .where(
        and(
          eq(quotes.id, id),
          inArray(quotes.status, [...EDITABLE_QUOTE_STATUSES]),
        ),
      ),
    logQuoteEvent(db, id, 'edited'),
  ])
  return { ok: true }
}

/**
 * Replaces every item and text field of a quote with the editor's values,
 * recurring and optional items included.
 */
export async function saveQuoteEdit(
  db: Db,
  edit: QuoteEditInput,
  now = new Date(),
): Promise<SaveQuoteEditResult> {
  const found = await findEditableQuote(db, edit.id)
  if (!found.ok) return found
  const validity = await validityEdit(db, found.quote, edit.validUntil, now)
  if (!validity.ok) return validity
  const taxRateBps = await quoteTaxRate(db, found.quote)
  return writeQuoteEdit(
    db,
    found.quote,
    buildQuoteBreakdown(edit.items, edit.discount, taxRateBps),
    taxRateBps,
    { ...documentFields(edit), ...validity.columns },
  )
}

/**
 * What the editor's "Valid until" field changes. A date is stored as the
 * owner's own. Clearing one on a sent quote goes back to counting from the day
 * it was sent, and an unsent quote has no date until then.
 */
async function validityEdit(
  db: Db,
  quote: {
    validUntil: string | null
    validUntilFixed: boolean
    sentAt: string | null
  },
  chosen: string,
  now: Date,
): Promise<
  | {
      ok: true
      columns: { validUntil?: string | null; validUntilFixed?: boolean }
    }
  | { ok: false; error: string }
> {
  if (!chosen && !quote.validUntilFixed) return { ok: true, columns: {} }
  // The stored date may be saved again after it has passed.
  if (quote.validUntilFixed && chosen === quote.validUntil) {
    return { ok: true, columns: {} }
  }
  const settings = await db.query.settings.findFirst()
  const timeZone = settings?.timeZone ?? DEFAULT_TIME_ZONE
  if (chosen) {
    if (chosen < localToday(now, timeZone)) {
      return { ok: false, error: 'Valid until cannot be in the past.' }
    }
    return {
      ok: true,
      columns: { validUntil: chosen, validUntilFixed: true },
    }
  }
  const validUntil = quote.sentAt
    ? addDays(
        localToday(new Date(quote.sentAt), timeZone),
        settings?.quoteValidityDays ?? 30,
      )
    : null
  return { ok: true, columns: { validUntil, validUntilFixed: false } }
}

/**
 * Replaces the required one-time lines only, as MCP `update_quote` does.
 * Recurring lines and optional lines stay as they were, and so do the text
 * fields the edit leaves out.
 * The new lines have no details, because the edit has no field for them.
 */
export async function saveQuoteLines(
  db: Db,
  edit: QuoteLinesEditInput,
): Promise<SaveQuoteEditResult> {
  const found = await findEditableQuote(db, edit.id)
  if (!found.ok) return found
  const taxRateBps = await quoteTaxRate(db, found.quote)
  const lines: PricedLine[] = edit.items.map((item) => ({
    serviceId: `item-${createId()}`,
    name: item.description,
    billing: 'one_time',
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    baseAmount: item.unitPrice * item.quantity,
    options: [],
    amount: item.unitPrice * item.quantity,
    taxable: item.taxable,
  }))
  const breakdown = totalsFor(
    lines,
    found.breakdown.recurring.lines,
    taxRateBps,
    edit.discount,
    found.breakdown.optional ?? [],
  )
  return writeQuoteEdit(db, found.quote, breakdown, taxRateBps, {
    adminNote: edit.adminNote,
    ...textColumns(edit),
  })
}

// A quote keeps the rate it was priced at. Quotes from before the rate was
// stored take the current one.
const quoteTaxRate = async (db: Db, quote: { taxRateBps: number | null }) =>
  quote.taxRateBps ?? (await db.query.settings.findFirst())?.taxRateBps ?? 0

async function writeQuoteEdit(
  db: Db,
  quote: { id: string; total: number; currency: string },
  breakdown: PricingBreakdown,
  taxRateBps: number,
  fields: Partial<
    ReturnType<typeof documentFields> & {
      validUntil: string | null
      validUntilFixed: boolean
    }
  >,
): Promise<SaveQuoteEditResult> {
  const changed = breakdown.total !== quote.total
  await batch(db, [
    db
      .update(quotes)
      .set({ ...fields, breakdown, total: breakdown.total, taxRateBps })
      .where(
        and(
          eq(quotes.id, quote.id),
          inArray(quotes.status, [...EDITABLE_QUOTE_STATUSES]),
        ),
      ),
    logQuoteEvent(
      db,
      quote.id,
      'edited',
      changed
        ? `Total ${formatMinor(quote.total, quote.currency)} to ${formatMinor(breakdown.total, quote.currency)}`
        : '',
    ),
  ])
  return { ok: true }
}

const DUPLICATE_WINDOW_MS = 10 * 60 * 1000

const canonicalSelection = (selection: QuoteSelectionInput) =>
  JSON.stringify(
    [...selection]
      .map((s) => ({
        serviceId: s.serviceId,
        quantity: s.quantity,
        optionIds: [...s.optionIds].sort(),
      }))
      .sort((a, b) => a.serviceId.localeCompare(b.serviceId)),
  )

type QuoteSelectionInput = {
  serviceId: string
  quantity: number
  optionIds: string[]
}[]

/**
 * A double click or a retry after a timeout sends the same request twice.
 * Treat the same email asking for the same selection within ten minutes as
 * one quote and hand back the first.
 */
async function findRecentDuplicate(
  db: Db,
  email: string,
  selection: QuoteSelectionInput,
): Promise<string | null> {
  const since = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString()
  const recent = await db
    .select({ id: quotes.id, selection: quotes.selection })
    .from(quotes)
    .where(
      and(
        sql`lower(${quotes.contactEmail}) = lower(${email})`,
        gte(quotes.createdAt, since),
      ),
    )
    .orderBy(desc(quotes.createdAt))
    .limit(20)
  const wanted = canonicalSelection(selection)
  return (
    recent.find((q) => canonicalSelection(q.selection) === wanted)?.id ?? null
  )
}

const DISMISSABLE_STATUSES = ['new', 'sent', 'expired', 'declined'] as const

// D1 binds at most 100 values per statement. Each chunk also binds the
// statuses and the new status.
const DISMISS_CHUNK = 50

/**
 * One D1 batch, so either every quote is dismissed or none is. Each chunk
 * logs its events from the rows its update is about to change, which keeps
 * every statement under D1's bound-value limit.
 */
export async function dismissQuotes(db: Db, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return []
  const statements = []
  for (let i = 0; i < unique.length; i += DISMISS_CHUNK) {
    const dismissable = and(
      inArray(quotes.id, unique.slice(i, i + DISMISS_CHUNK)),
      inArray(quotes.status, [...DISMISSABLE_STATUSES]),
    )
    statements.push(
      db
        .insert(quoteEvents)
        .select(
          sql`select lower(hex(randomblob(12))), ${quotes.id}, 'dismissed', '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') from ${quotes} where ${dismissable}`,
        ),
      db
        .update(quotes)
        .set({ status: 'dismissed' })
        .where(dismissable)
        .returning({ id: quotes.id }),
    )
  }
  const results = await batch(db, statements)
  return results.flatMap((result, index) =>
    index % 2 === 1 ? (result as { id: string }[]).map((row) => row.id) : [],
  )
}
