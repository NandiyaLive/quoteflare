import { loadToday } from './settings'
import { localToday } from '#/lib/leads'
import { DEFAULT_TIME_ZONE } from '#/lib/settings'
import { displayOf, type DisplayCurrency } from '#/lib/currencies'
import { and, asc, desc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { Db } from '#/db'
import { schema } from '#/db'
import type {
  InvoiceEventType,
  InvoiceStatus,
  PaymentMethod,
} from '#/db/schema'
import {
  addDays,
  advanceFor,
  canTransition,
  computeInvoiceTotals,
  invoicePaymentSchema,
  invoiceStatusChangeSchema,
  PAYMENT_METHOD_LABELS,
  paymentOf,
  paidOnProblem,
  STATUS_EVENTS,
  type InvoiceAdvance,
  type InvoiceData,
  type InvoicePaymentInput,
  type InvoiceTotals,
} from '#/lib/invoices'
import { createId, createPublicToken, isPublicToken } from '#/lib/id'
import { groupBy } from '#/lib/utils'
import type { z } from 'zod'

const { invoices, invoiceItems, invoiceEvents, clients, settings } = schema

const nowSql = sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`

// Returns an unexecuted insert so callers can add it to a batch or await it.
export const logInvoiceEvent = (
  db: Db,
  invoiceId: string,
  type: InvoiceEventType,
  detail = '',
) => db.insert(invoiceEvents).values({ invoiceId, type, detail })

/**
 * An event written only while `condition` holds. Placed before the update it
 * describes in the same batch, so it is written exactly when that update's
 * matching condition holds.
 */
export const logInvoiceEventIf = (
  db: Db,
  invoiceId: string,
  type: InvoiceEventType,
  detail: string,
  condition: SQL,
) =>
  db
    .insert(invoiceEvents)
    .select(
      sql`select ${createId()}, ${invoiceId}, ${type}, ${detail}, ${nowSql} where ${condition}`,
    )

const hasStatus = (id: string, status: InvoiceStatus | InvoiceStatus[]) =>
  sql`exists (select 1 from ${invoices} where ${invoices.id} = ${id} and ${
    Array.isArray(status)
      ? inArray(invoices.status, status)
      : eq(invoices.status, status)
  })`

export const listInvoiceEvents = (db: Db, invoiceId: string) =>
  db
    .select()
    .from(invoiceEvents)
    .where(eq(invoiceEvents.invoiceId, invoiceId))
    .orderBy(desc(invoiceEvents.createdAt), desc(invoiceEvents.id))

export type InvoiceListRow = {
  id: string
  number: string
  clientId: string
  clientName: string
  clientCompany: string
  status: InvoiceStatus
  issueDate: string
  dueDate: string
  currency: string
  displayCurrency: string | null
  displayRate: number | null
  lastViewedAt: string | null
} & InvoiceTotals

type InvoiceItemRow = {
  id: string
  description: string
  details: string
  quantity: number
  unitPrice: number
  taxable: boolean
}

export type InvoiceDetail = {
  invoice: typeof invoices.$inferSelect
  client: {
    id: string
    name: string
    company: string
    email: string
    address: string
    archived: boolean
  }
  items: InvoiceItemRow[]
  totals: InvoiceTotals
}

export type PublicInvoice = {
  invoice: {
    number: string
    status: InvoiceStatus
    issueDate: string
    dueDate: string
    currency: string
    display: DisplayCurrency | null
    taxRateBps: number
    notes: string
    paymentLink: string
    paidOn: string | null
  }
  advance: InvoiceAdvance | null
  /** `YYYY-MM-DD` in the business time zone, to count the days to the due date. */
  today: string
  client: { name: string; company: string; email: string; address: string }
  business: InvoiceBusiness
  items: InvoiceItemRow[]
  totals: InvoiceTotals
}

export type InvoiceBusiness = ReturnType<typeof invoiceBusiness>

/** The business details the invoice layout draws. Empty without a settings row. */
export const invoiceBusiness = (
  row: typeof settings.$inferSelect | undefined,
) => ({
  name: row?.businessName.trim() ?? '',
  email: row?.email ?? '',
  phone: row?.phone ?? '',
  address: row?.address ?? '',
  paymentInstructions: row?.paymentInstructions ?? '',
  bank: {
    name: row?.bankName ?? '',
    branch: row?.bankBranch ?? '',
    accountName: row?.bankAccountName ?? '',
    accountNumber: row?.bankAccountNumber ?? '',
    swiftCode: row?.bankSwiftCode ?? '',
  },
  hasLogo: Boolean(row?.logoKey),
})

export const loadInvoiceBusiness = async (db: Db) =>
  invoiceBusiness(await db.query.settings.findFirst())

export type ChangeStatusResult =
  | { ok: true; status: InvoiceStatus; publicToken: string | null }
  | { ok: false; error: string }

export type SaveInvoiceResult =
  { ok: true; id: string; number: string } | { ok: false; error: string }

export const batch = (db: Db, statements: BatchItem<'sqlite'>[]) =>
  db.batch(statements as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])

// A batch result is typed per statement, which a built-up list loses.
export const rowCount = (result: unknown) => (result as unknown[]).length

// Reads and increments the same row inside one batch, so two writers cannot
// receive the same number.
export const invoiceNumberSql = (issueDate: string) =>
  sql<string>`(select ${settings.invoicePrefix} || '-' || ${issueDate.slice(0, 4)} || '-' || printf('%04d', ${settings.nextInvoiceNumber}) from ${settings} where ${settings.id} = 'main')`

export const incrementInvoiceNumber = (db: Db, only?: SQL) =>
  db
    .update(settings)
    .set({ nextInvoiceNumber: sql`${settings.nextInvoiceNumber} + 1` })
    .where(and(eq(settings.id, 'main'), only))

export async function findInvoice(db: Db, id: string) {
  const [invoice] = await db
    .select()
    .from(invoices)
    .where(eq(invoices.id, id))
    .limit(1)
  return invoice
}

export async function listInvoices(db: Db): Promise<InvoiceListRow[]> {
  const [rows, items] = await Promise.all([
    db
      .select({
        id: invoices.id,
        number: invoices.number,
        clientId: invoices.clientId,
        clientName: clients.name,
        clientCompany: clients.company,
        status: invoices.status,
        issueDate: invoices.issueDate,
        dueDate: invoices.dueDate,
        currency: invoices.currency,
        displayCurrency: invoices.displayCurrency,
        displayRate: invoices.displayRate,
        lastViewedAt: invoices.lastViewedAt,
        taxRateBps: invoices.taxRateBps,
        discount: invoices.discount,
      })
      .from(invoices)
      .innerJoin(clients, eq(clients.id, invoices.clientId))
      .orderBy(desc(invoices.issueDate), desc(invoices.number)),
    db
      .select({
        invoiceId: invoiceItems.invoiceId,
        quantity: invoiceItems.quantity,
        unitPrice: invoiceItems.unitPrice,
        taxable: invoiceItems.taxable,
      })
      .from(invoiceItems),
  ])

  const byInvoice = groupBy(items, (item) => item.invoiceId)

  return rows.map(({ taxRateBps, discount, ...row }) => ({
    ...row,
    ...computeInvoiceTotals(byInvoice.get(row.id) ?? [], taxRateBps, discount),
  }))
}

export async function getInvoice(
  db: Db,
  id: string,
): Promise<InvoiceDetail | null> {
  const invoice = await findInvoice(db, id)
  if (!invoice) return null

  const [client, items] = await Promise.all([
    db
      .select({
        id: clients.id,
        name: clients.name,
        company: clients.company,
        email: clients.email,
        address: clients.address,
        archived: clients.archived,
      })
      .from(clients)
      .where(eq(clients.id, invoice.clientId))
      .limit(1),
    db
      .select({
        id: invoiceItems.id,
        description: invoiceItems.description,
        details: invoiceItems.details,
        quantity: invoiceItems.quantity,
        unitPrice: invoiceItems.unitPrice,
        taxable: invoiceItems.taxable,
      })
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, id))
      .orderBy(asc(invoiceItems.sortOrder), asc(invoiceItems.id)),
  ])

  return {
    invoice,
    client: client[0],
    items,
    totals: computeInvoiceTotals(items, invoice.taxRateBps, invoice.discount),
  }
}

async function checkClient(db: Db, clientId: string, currentClientId?: string) {
  const [client] = await db
    .select()
    .from(clients)
    .where(eq(clients.id, clientId))
    .limit(1)
  if (!client) return 'Choose an existing client.'
  if (client.archived && clientId !== currentClientId) {
    return 'Archived clients cannot be invoiced. Restore the client first.'
  }
  return null
}

export const isDuplicateNumber = (error: unknown) =>
  String((error as { cause?: unknown })?.cause ?? error).includes(
    'UNIQUE constraint failed: invoices.number',
  )

/** A display currency must be one the business approved, other than the base. */
function checkDisplayCurrency(
  business: { currency: string; approvedCurrencies: string[] },
  data: InvoiceData,
) {
  if (!data.displayCurrency) return null
  if (
    data.displayCurrency === business.currency ||
    !business.approvedCurrencies.includes(data.displayCurrency)
  ) {
    return `${data.displayCurrency} is not an approved currency. Add it in settings.`
  }
  return null
}

/**
 * Why a draft cannot be saved, or null. Writes nothing, so a tool can check
 * before it stores an approval request.
 */
export async function draftProblem(
  db: Db,
  data: InvoiceData,
  existing?: { status: InvoiceStatus; clientId: string },
) {
  if (existing && existing.status !== 'draft') {
    return 'Only draft invoices can be edited.'
  }
  const clientError = await checkClient(db, data.clientId, existing?.clientId)
  if (clientError) return clientError
  const business = await db.query.settings.findFirst()
  return business ? checkDisplayCurrency(business, data) : null
}

/** Why an invoice's advance cannot be marked, or null. */
export function advancePaidProblem(invoice: {
  advanceBps: number | null
  status: InvoiceStatus
}) {
  if (!invoice.advanceBps) return 'This invoice has no advance.'
  if (invoice.status !== 'sent' && invoice.status !== 'overdue') {
    return 'Only a sent or overdue invoice can have its advance marked paid.'
  }
  return null
}

export async function createInvoice(
  db: Db,
  data: InvoiceData,
): Promise<SaveInvoiceResult> {
  const clientError = await checkClient(db, data.clientId)
  if (clientError) return { ok: false, error: clientError }
  const business = await db.query.settings.findFirst()
  if (!business) {
    return {
      ok: false,
      error: 'Save your business details in settings before creating invoices.',
    }
  }
  const displayError = checkDisplayCurrency(business, data)
  if (displayError) return { ok: false, error: displayError }

  return insertInvoice(
    db,
    {
      clientId: data.clientId,
      issueDate: data.issueDate,
      dueDate: data.dueDate,
      currency: sql<string>`(select ${settings.currency} from ${settings} where ${settings.id} = 'main')`,
      displayCurrency: data.displayCurrency,
      displayRate: data.displayCurrency ? data.displayRate : null,
      taxRateBps: data.taxRate,
      discount: data.discount,
      advanceBps: data.advance,
      notes: data.notes,
      paymentLink: data.paymentLink,
    },
    data.items,
  )
}

type NewInvoice = Omit<
  typeof invoices.$inferInsert,
  'id' | 'number' | 'currency'
> & {
  issueDate: string
  // A new invoice reads the base currency from settings inside the batch.
  currency: string | SQL<string>
}

/**
 * Inserts a draft with the next number, its items and its `created` event in
 * one batch.
 */
async function insertInvoice(
  db: Db,
  values: NewInvoice,
  items: Omit<InvoiceItemRow, 'id'>[],
  createdDetail = '',
): Promise<SaveInvoiceResult> {
  const id = createId()
  try {
    await batch(db, [
      db
        .insert(invoices)
        .values({ ...values, id, number: invoiceNumberSql(values.issueDate) }),
      ...items.map((item, index) =>
        db.insert(invoiceItems).values({
          invoiceId: id,
          description: item.description,
          details: item.details,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          sortOrder: index,
          taxable: item.taxable,
        }),
      ),
      incrementInvoiceNumber(db),
      logInvoiceEvent(db, id, 'created', createdDetail),
    ])
  } catch (error) {
    if (isDuplicateNumber(error)) {
      return {
        ok: false,
        error:
          'That invoice number is already used. Raise the next invoice number in settings.',
      }
    }
    throw error
  }

  const created = await db
    .select({ number: invoices.number })
    .from(invoices)
    .where(eq(invoices.id, id))
  return { ok: true, id, number: created[0].number }
}

/**
 * A new draft with the next number and the source's client, items, discount,
 * tax rate, currency, notes, payment link and advance percentage. It is issued
 * `today` and due after the payment terms in settings.
 */
export async function duplicateInvoice(
  db: Db,
  id: string,
  today: string,
): Promise<SaveInvoiceResult> {
  const source = await getInvoice(db, id)
  if (!source) return { ok: false, error: 'Invoice not found.' }
  const { invoice } = source
  const clientError = await checkClient(db, invoice.clientId)
  if (clientError) return { ok: false, error: clientError }
  const business = await db.query.settings.findFirst()
  if (!business) {
    return {
      ok: false,
      error: 'Save your business details in settings before creating invoices.',
    }
  }
  return insertInvoice(
    db,
    {
      clientId: invoice.clientId,
      issueDate: today,
      dueDate: addDays(today, business.paymentTermDays),
      currency: invoice.currency,
      taxRateBps: invoice.taxRateBps,
      discount: invoice.discount,
      advanceBps: invoice.advanceBps,
      notes: invoice.notes,
      paymentLink: invoice.paymentLink,
    },
    source.items,
    `Copied from ${invoice.number}`,
  )
}

export async function updateInvoice(
  db: Db,
  id: string,
  data: InvoiceData,
): Promise<SaveInvoiceResult> {
  const existing = await findInvoice(db, id)
  if (!existing) return { ok: false, error: 'Invoice not found.' }
  if (existing.status !== 'draft') {
    return { ok: false, error: 'Only draft invoices can be edited.' }
  }
  const clientError = await checkClient(db, data.clientId, existing.clientId)
  if (clientError) return { ok: false, error: clientError }
  const business = await db.query.settings.findFirst()
  const displayError = checkDisplayCurrency(
    {
      currency: existing.currency,
      approvedCurrencies: business?.approvedCurrencies ?? [],
    },
    data,
  )
  if (displayError) return { ok: false, error: displayError }

  // Every statement re-checks the draft status so a status change between the
  // read above and the batch cannot leave a half-edited invoice.
  const stillDraft = hasStatus(id, 'draft')

  const [, updated] = await batch(db, [
    logInvoiceEventIf(db, id, 'edited', '', stillDraft),
    db
      .update(invoices)
      .set({
        clientId: data.clientId,
        issueDate: data.issueDate,
        dueDate: data.dueDate,
        displayCurrency: data.displayCurrency,
        displayRate: data.displayCurrency ? data.displayRate : null,
        taxRateBps: data.taxRate,
        discount: data.discount,
        advanceBps: data.advance,
        notes: data.notes,
        paymentLink: data.paymentLink,
      })
      .where(and(eq(invoices.id, id), eq(invoices.status, 'draft')))
      .returning({ id: invoices.id }),
    db
      .delete(invoiceItems)
      .where(and(eq(invoiceItems.invoiceId, id), stillDraft)),
    ...data.items.map((item, index) =>
      db
        .insert(invoiceItems)
        .select(
          sql`select ${createId()}, ${id}, ${item.description}, ${item.quantity}, ${item.unitPrice}, ${index}, ${item.taxable ? 1 : 0}, ${item.details} where ${stillDraft}`,
        ),
    ),
  ])

  if (rowCount(updated) === 0) {
    return { ok: false, error: 'Only draft invoices can be edited.' }
  }
  return { ok: true, id, number: existing.number }
}

export type RecordedPayment = {
  paidOn: string
  method: PaymentMethod | null
  reference: string
}

/**
 * The update matches on the status the caller read, so a concurrent change
 * makes it a no-op instead of an unchecked transition. It returns no row then.
 * The caller checks that `from` may move to `to`. A move to sent clears the
 * payment, which only a paid invoice has.
 */
export const statusUpdate = (
  db: Db,
  id: string,
  from: InvoiceStatus,
  to: InvoiceStatus,
  token: string,
  payment?: RecordedPayment,
) =>
  db
    .update(invoices)
    .set({
      status: to,
      ...(to === 'sent'
        ? {
            publicToken: sql`coalesce(${invoices.publicToken}, ${token})`,
            sentAt: sql`coalesce(${invoices.sentAt}, ${new Date().toISOString()})`,
            paidOn: null,
            paymentMethod: null,
            paymentReference: '',
          }
        : {}),
      ...(to === 'paid' && payment
        ? {
            paidOn: payment.paidOn,
            paymentMethod: payment.method,
            paymentReference: payment.reference,
          }
        : {}),
    })
    .where(and(eq(invoices.id, id), eq(invoices.status, from)))
    .returning({ status: invoices.status, publicToken: invoices.publicToken })

/**
 * The event for a move from `from` to `to`, written only if the invoice still
 * has `from`. Put it right before `statusUpdate` in the same batch.
 */
export const statusEvent = (
  db: Db,
  id: string,
  from: InvoiceStatus,
  to: Exclude<InvoiceStatus, 'draft'>,
  detail = '',
) =>
  logInvoiceEventIf(
    db,
    id,
    from === 'paid' && to === 'sent' ? 'unpaid' : STATUS_EVENTS[to],
    detail,
    hasStatus(id, from),
  )

/** The payment as an event detail, for example "2026-12-10, Cash, ref 42". */
export const paymentDetail = ({ paidOn, method, reference }: RecordedPayment) =>
  [
    paidOn,
    method && PAYMENT_METHOD_LABELS[method],
    reference && `ref ${reference}`,
  ]
    .filter(Boolean)
    .join(', ')

const STATUS_CHANGED = {
  ok: false,
  error: 'The invoice status changed meanwhile. Reload and try again.',
} as const

async function moveStatus(
  db: Db,
  existing: { id: string; status: InvoiceStatus },
  to: Exclude<InvoiceStatus, 'draft'>,
  token: string,
  payment?: RecordedPayment,
): Promise<ChangeStatusResult> {
  const [, [updated]] = await batch(db, [
    statusEvent(
      db,
      existing.id,
      existing.status,
      to,
      payment ? paymentDetail(payment) : '',
    ),
    statusUpdate(db, existing.id, existing.status, to, token, payment),
  ])
  if (!updated) return STATUS_CHANGED
  return {
    ok: true,
    ...(updated as { status: InvoiceStatus; publicToken: string | null }),
  }
}

export type ChangeStatusOptions = {
  token?: string
  /** For a move to paid. Without a date it records `today`. */
  payment?: InvoicePaymentInput
  /** `YYYY-MM-DD`. Defaults to today in the business time zone. */
  today?: string
}

/**
 * Moves a sent or overdue invoice to paid and records the day the money
 * arrived, how it was paid and an optional reference. The date cannot be
 * before the issue date or after `today`.
 */
export async function markInvoicePaid(
  db: Db,
  id: string,
  payment: InvoicePaymentInput,
  today?: string,
): Promise<ChangeStatusResult> {
  const parsed = invoicePaymentSchema.safeParse(payment)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0].message }
  }
  const existing = await findInvoice(db, id)
  if (!existing) return { ok: false, error: 'Invoice not found.' }
  if (!canTransition(existing.status, 'paid')) {
    return {
      ok: false,
      error: `An invoice cannot move from ${existing.status} to paid.`,
    }
  }
  const businessToday = today ?? (await loadToday(db))
  const paidOn = parsed.data.paidOn ?? businessToday
  const problem = paidOnProblem(paidOn, existing.issueDate, businessToday)
  if (problem) return { ok: false, error: problem }

  return moveStatus(db, existing, 'paid', '', {
    paidOn,
    method: parsed.data.method,
    reference: parsed.data.reference,
  })
}

export async function changeInvoiceStatus(
  db: Db,
  id: string,
  to: InvoiceStatus,
  { token = createPublicToken(), payment, today }: ChangeStatusOptions = {},
): Promise<ChangeStatusResult> {
  if (to === 'paid') return markInvoicePaid(db, id, payment ?? {}, today)

  const existing = await findInvoice(db, id)
  if (!existing) return { ok: false, error: 'Invoice not found.' }
  if (to === 'draft' || !canTransition(existing.status, to)) {
    return {
      ok: false,
      error: `An invoice cannot move from ${existing.status} to ${to}.`,
    }
  }
  return moveStatus(db, existing, to, token)
}

/** A status change as the admin action receives it, payment fields included. */
export const applyStatusChange = (
  db: Db,
  change: z.output<typeof invoiceStatusChangeSchema>,
  token?: string,
) =>
  changeInvoiceStatus(db, change.id, change.status, {
    token,
    payment: paymentOf(change),
    today: change.today,
  })

export async function getPublicInvoice(
  db: Db,
  token: string,
  now = new Date(),
): Promise<PublicInvoice | null> {
  if (!isPublicToken(token)) return null

  const [invoice] = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.publicToken, token), ne(invoices.status, 'draft')))
    .limit(1)
  if (!invoice) return null

  const [client, business, items] = await Promise.all([
    db.select().from(clients).where(eq(clients.id, invoice.clientId)).limit(1),
    db.query.settings.findFirst(),
    db
      .select({
        id: invoiceItems.id,
        description: invoiceItems.description,
        details: invoiceItems.details,
        quantity: invoiceItems.quantity,
        unitPrice: invoiceItems.unitPrice,
        taxable: invoiceItems.taxable,
      })
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, invoice.id))
      .orderBy(asc(invoiceItems.sortOrder), asc(invoiceItems.id)),
  ])

  const totals = computeInvoiceTotals(
    items,
    invoice.taxRateBps,
    invoice.discount,
  )
  return {
    invoice: {
      number: invoice.number,
      status: invoice.status,
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      currency: invoice.currency,
      display: displayOf(invoice),
      taxRateBps: invoice.taxRateBps,
      notes: invoice.notes,
      paymentLink: invoice.paymentLink,
      paidOn: invoice.paidOn,
    },
    advance: advanceFor(
      totals.total,
      invoice.advanceBps,
      invoice.advancePaidAt,
    ),
    today: localToday(now, business?.timeZone ?? DEFAULT_TIME_ZONE),
    client: {
      name: client[0].name,
      company: client[0].company,
      email: client[0].email,
      address: client[0].address,
    },
    business: invoiceBusiness(business),
    items,
    totals,
  }
}

export type SetAdvancePaidResult =
  { ok: true; paidAt: string | null } | { ok: false; error: string }

/** Records or clears the date the advance was paid. The invoice status is not touched. */
export async function setAdvancePaid(
  db: Db,
  id: string,
  paid: boolean,
  now = new Date(),
): Promise<SetAdvancePaidResult> {
  const existing = await findInvoice(db, id)
  if (!existing) return { ok: false, error: 'Invoice not found.' }
  const problem = advancePaidProblem(existing)
  if (problem) return { ok: false, error: problem }

  const paidAt = paid ? now.toISOString() : null
  const [, [updated]] = await batch(db, [
    logInvoiceEventIf(
      db,
      id,
      paid ? 'advance_paid' : 'advance_unpaid',
      '',
      hasStatus(id, ['sent', 'overdue']),
    ),
    db
      .update(invoices)
      .set({ advancePaidAt: paidAt })
      .where(
        and(eq(invoices.id, id), inArray(invoices.status, ['sent', 'overdue'])),
      )
      .returning({ id: invoices.id }),
  ])
  if (!updated) return STATUS_CHANGED
  return { ok: true, paidAt }
}
