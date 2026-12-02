import {
  type AccountingCustomer,
  type AccountingInvoice,
  type AccountingPayment,
  CUSTOMER_ENTITY,
  INVOICE_ENTITY,
  PAYMENT_ENTITY,
  loadCustomerForAccounting,
  loadInvoiceForAccounting,
  loadInvoicePdfForAccounting,
  loadPaymentForAccounting,
  recordPulledPayment,
  removePulledPayment,
  workshopCurrency,
  workshopDistanceUnit,
  workshopVehicleLabel,
} from '@/features/integrations/Lib/accounting-sync'
import type {
  ConnectorContext,
  ConnectorServer,
  JobOutcome,
  LinkRecord,
} from '@/features/integrations/Lib/types'
import { isCloudInstance } from '@/lib/cloud-instance'
import { zonedDayKey } from '@/lib/timezone'
import { CONSUMER_ENV, manifest } from './manifest'
import {
  CURRENCY,
  NO_VAT_NUMBER,
  PAGE_SIZE,
  PULL_BATCH,
  type ReferenceChoice,
  type TxCustomer,
  type TxDepartment,
  type TxInvoice,
  type TxPaymentType,
  type TxProduct,
  type TxVatType,
  type TxWhoAmI,
  type VatRegistration,
  WALK_IN_NAME,
  billedTotals,
  bookedTotals,
  buildCustomer,
  buildCustomerUpdate,
  buildInvoice,
  carriesVat,
  checksumOf,
  customerName,
  dayAfter,
  errorCode,
  errorMessage,
  fromCents,
  invoiceDifferences,
  localPaymentMethod,
  methodPaymentTypeKey,
  money,
  normalName,
  paymentsOn,
  toCents,
  tripletexInvoiceNumber,
  tripletexOrigin,
  vatNumberForRate,
} from './mapping'

const PROVIDER = 'tripletex'
const API = `${tripletexOrigin(process.env.TRIPLETEX_API_URL)}/v2`
/** A list is read to the end, but not without one: 20 pages of 1000. */
const MAX_PAGES = 20
/** What is known about the company and its VAT codes is read again after a day. */
const FACTS_TTL_MS = 24 * 60 * 60 * 1000
/** A settled invoice is still read for this long, in case a payment on it is reversed there. */
const SETTLED_WATCH_MS = 30 * 24 * 60 * 60 * 1000
/** A payment this far over what Tripletex shows as owed is a rounding gap, and is trimmed. */
const ROUNDING_SLACK = 5
/** The fields read back for an invoice: amounts, balance and the postings payments make. */
const INVOICE_FIELDS =
  'id,invoiceNumber,invoiceDate,invoiceDueDate,customer(id),amount,amountExcludingVat,amountRoundoff,amountOutstanding,isCredited,isCreditNote,voucher(id),postings(id,date,amount,type,postingRuleId,voucher(id,reverseVoucher(id)))'

export class TripletexError extends Error {
  status: number
  code: number | null
  /** Tripletex's x-tlx-request-id; its support asks for it. */
  requestId: string | null
  constructor(status: number, body: string, requestId: string | null) {
    super(
      `Tripletex: ${errorMessage(body) || `HTTP ${status}`}${requestId ? ` (request ${requestId})` : ''}`
    )
    this.status = status
    this.code = errorCode(body)
    this.requestId = requestId
  }
}

interface CompanyFacts {
  companyId: number
  name: string | null
  vatRegistration: VatRegistration | null
  fetchedAt: string
}

interface VatCatalog {
  companyId: number
  types: { id: number; number: string; percentage: number; name: string }[]
  fetchedAt: string
}

interface State {
  company: CompanyFacts | null
  vatTypes: VatCatalog | null
  walkIn: { companyId: number; customerId: number } | null
  defaultPaymentType: { companyId: number; id: number } | null
}

function stateOf(ctx: ConnectorContext): State {
  const s = ctx.connection.state
  const obj = <T>(v: unknown): T | null => (typeof v === 'object' && v !== null ? (v as T) : null)
  return {
    company: obj<CompanyFacts>(s.company),
    vatTypes: obj<VatCatalog>(s.vatTypes),
    walkIn: obj<NonNullable<State['walkIn']>>(s.walkIn),
    defaultPaymentType: obj<NonNullable<State['defaultPaymentType']>>(s.defaultPaymentType),
  }
}

const REFERENCE_CHOICES: readonly ReferenceChoice[] = [
  'vehicle',
  'title',
  'invoiceNumber',
  'customerReference',
  'none',
]

function settingsOf(ctx: ConnectorContext) {
  const s = ctx.connection.settings
  const str = (k: string) => (typeof s[k] === 'string' && (s[k] as string).trim()) || null
  const id = (k: string) => {
    const n = Number(str(k))
    return Number.isInteger(n) && n > 0 ? n : null
  }
  const startDate = str('startDate')
  const reference = str('reference') as ReferenceChoice | null
  return {
    pushInvoices: s.pushInvoices !== false,
    pushOnComplete: s.pushOnComplete === true,
    startDate: startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : null,
    tripletexNumbers: s.invoiceNumbers === 'tripletex',
    reference: reference && REFERENCE_CHOICES.includes(reference) ? reference : 'vehicle',
    includeVehicle: s.includeVehicle !== false,
    includeNotes: s.includeNotes !== false,
    includePartNumbers: s.includePartNumbers !== false,
    laborProduct: id('laborProduct'),
    partsProduct: id('partsProduct'),
    shopFeeProduct: id('shopFeeProduct'),
    zeroVatType: id('zeroVatType'),
    department: id('department'),
    attachPdf: s.attachPdf !== false,
    updateContacts: s.updateContacts !== false,
    creditOnDelete: s.creditOnDelete !== false,
    pushPayments: s.pushPayments !== false,
    paymentType: id('paymentType'),
    cashPaymentType: id('cashPaymentType'),
    cardPaymentType: id('cardPaymentType'),
    transferPaymentType: id('transferPaymentType'),
    onlinePaymentType: id('onlinePaymentType'),
    manualPaidAsPayment: s.manualPaidAsPayment === true,
    pullPayments: s.pullPayments !== false,
  }
}

type Settings = ReturnType<typeof settingsOf>

interface CallInit {
  method?: string
  query?: Record<string, string | number | boolean | undefined>
  body?: unknown
  form?: FormData
}

/* ---------- the token way in ---------- */

/**
 * Session tokens made from a pasted token, per connection and company. Kept
 * in this process only: Tripletex asks that tokens are made when needed with
 * a short life and never stored in plain text, and making one again costs a
 * single call.
 */
const sessions = new Map<string, { token: string; until: number }>()
/** How long a session token is used before a new one is made. */
const SESSION_REUSE_MS = 6 * 60 * 60 * 1000

/** A company API token (a JWT, as Tripletex issues them), as opposed to an employee token. */
function isCompanyApiToken(token: string): boolean {
  return token.startsWith('tlxr_') || /^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(token)
}

async function createSession(apiToken: string): Promise<string> {
  let res: Response
  if (isCompanyApiToken(apiToken)) {
    if (isCloudInstance()) {
      throw new Error(
        "This is a company API key, which Tripletex allows only for an integration of your own. Create a user key for Torqvoice instead: in Tripletex, the person's «API-tilgang» tab, «Ny nøkkel»."
      )
    }
    res = await fetch(`${API}/token/session/:createFromRefreshToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ refreshToken: apiToken, ttlSeconds: 8 * 60 * 60 }),
    })
  } else {
    const consumerToken = process.env[CONSUMER_ENV]?.trim()
    if (!consumerToken) {
      throw new Error(
        "This install has no Tripletex consumer token, so a user key cannot be used. Paste the company's API key from «Selskap > API-nøkler» in Tripletex instead."
      )
    }
    // The session ends when Oslo passes midnight into this date.
    const expirationDate = dayAfter(dayAfter(zonedDayKey(new Date(), 'Europe/Oslo')))
    res = await fetch(`${API}/token/session/:create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ consumerToken, employeeToken: apiToken, expirationDate }),
    })
  }
  const text = await res.text()
  if (!res.ok) throw new TripletexError(res.status, text, res.headers.get('x-tlx-request-id'))
  const token = (JSON.parse(text) as { value?: { token?: string } }).value?.token
  if (!token) throw new Error('Tripletex answered without a session token')
  return token
}

async function sessionHeader(apiToken: string, key: string, company: string, fresh: boolean) {
  const known = sessions.get(key)
  let token = known && !fresh && known.until > Date.now() ? known.token : null
  if (!token) {
    token = await createSession(apiToken)
    sessions.set(key, { token, until: Date.now() + SESSION_REUSE_MS })
  }
  return `Basic ${Buffer.from(`${company}:${token}`).toString('base64')}`
}

function apiTokenOf(credentials: Record<string, unknown>): string | null {
  return typeof credentials.apiToken === 'string' && credentials.apiToken.trim()
    ? credentials.apiToken.trim()
    : null
}

/** The company a pasted token writes to: the one chosen, else the token owner's own (0). */
function companyUsername(settings: Record<string, unknown>): string {
  const chosen = Number(settings.companyId)
  return Number.isInteger(chosen) && chosen > 0 ? String(chosen) : '0'
}

/* ---------- transport ---------- */

async function call(ctx: ConnectorContext, path: string, init: CallInit = {}): Promise<Response> {
  const url = new URL(`${API}${path}`)
  for (const [k, v] of Object.entries(init.query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v))
  }
  const apiToken = apiTokenOf(ctx.credentials)
  const send = async (fresh: boolean) => {
    const headers: Record<string, string> = { Accept: 'application/json' }
    // OAuth: the platform puts the access token on the request itself.
    if (apiToken) {
      const company = companyUsername(ctx.connection.settings)
      headers.Authorization = await sessionHeader(
        apiToken,
        `${ctx.connection.id}:${company}`,
        company,
        fresh
      )
    }
    return ctx.http.fetch(url.toString(), {
      method: init.method ?? 'GET',
      headers,
      body: init.form ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
    })
  }
  let res = await send(false)
  // A session token Tripletex has let go of: one new one, once.
  if (res.status === 401 && apiToken) res = await send(true)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new TripletexError(res.status, text, res.headers.get('x-tlx-request-id'))
  }
  return res
}

/** A single value: Tripletex answers `{value}`. */
async function read<T>(ctx: ConnectorContext, path: string, init: CallInit = {}): Promise<T> {
  const res = await call(ctx, path, init)
  const text = await res.text()
  const parsed = text ? (JSON.parse(text) as { value?: T }) : {}
  return parsed.value as T
}

/** Every row of a list: Tripletex answers `{from, count, values}` and pages with from/count. */
async function list<T>(
  ctx: ConnectorContext,
  path: string,
  query: Record<string, string | number | boolean | undefined> = {}
): Promise<T[]> {
  const out: T[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await call(ctx, path, {
      query: { ...query, from: page * PAGE_SIZE, count: PAGE_SIZE },
    })
    const body = (await res.json()) as { values?: T[] }
    const values = body.values ?? []
    out.push(...values)
    if (values.length < PAGE_SIZE) break
  }
  return out
}

function isNotFound(err: unknown): boolean {
  return (
    err instanceof TripletexError && (err.status === 404 || err.code === 6000 || err.code === 6001)
  )
}

/* ---------- the company ---------- */

async function companyFacts(ctx: ConnectorContext): Promise<CompanyFacts> {
  const chosen = Number(companyUsername(ctx.connection.settings)) || null
  const known = stateOf(ctx).company
  if (
    known &&
    (chosen === null || known.companyId === chosen) &&
    Date.now() - Date.parse(known.fetchedAt) < FACTS_TTL_MS
  ) {
    return known
  }
  const me = await read<TxWhoAmI>(ctx, '/token/session/>whoAmI', {
    query: { fields: 'companyId,company(id,name)' },
  })
  const companyId = chosen ?? me.companyId ?? me.company?.id
  if (!companyId) throw new Error('Tripletex did not say which company the connection is for')
  let vatRegistration: VatRegistration | null = null
  try {
    const settings = await read<{ vatRegistrationStatus?: VatRegistration }>(
      ctx,
      '/ledger/vatSettings'
    )
    vatRegistration = settings?.vatRegistrationStatus ?? null
  } catch (err) {
    // Without the right to read it, the VAT code chosen in the settings decides.
    if (!(err instanceof TripletexError) || err.status !== 403) throw err
  }
  const facts: CompanyFacts = {
    companyId,
    name: me.company?.name ?? null,
    vatRegistration,
    fetchedAt: new Date().toISOString(),
  }
  await ctx.saveState({ company: facts })
  return facts
}

/** Not in the VAT register: every sale is booked without VAT. */
function outsideVatRegister(company: CompanyFacts): boolean {
  return company.vatRegistration === 'VAT_NOT_REGISTERED'
}

async function vatCatalog(ctx: ConnectorContext, companyId: number): Promise<VatCatalog['types']> {
  const known = stateOf(ctx).vatTypes
  if (
    known?.companyId === companyId &&
    Date.now() - Date.parse(known.fetchedAt) < FACTS_TTL_MS &&
    known.types.length > 0
  ) {
    return known.types
  }
  const rows = await list<TxVatType>(ctx, '/ledger/vatType', {
    typeOfVat: 'OUTGOING',
    fields: 'id,number,name,percentage',
  })
  const types = rows
    .filter((t) => typeof t.number === 'string')
    .map((t) => ({
      id: t.id,
      number: String(t.number),
      percentage: t.percentage ?? 0,
      name: t.name ?? '',
    }))
  await ctx.saveState({
    vatTypes: { companyId, types, fetchedAt: new Date().toISOString() } satisfies VatCatalog,
  })
  return types
}

/* ---------- links ---------- */

/**
 * Ids are only good in the company they came from. A workshop that tries the
 * connection on a test company and then moves to the real one would
 * otherwise carry the test company's customers and invoices along, so every
 * link names its company and one from another company counts as no link.
 */
async function linkFor(
  ctx: ConnectorContext,
  companyId: number,
  entity: string,
  id: string
): Promise<LinkRecord | null> {
  const link = await ctx.links.get(entity, id)
  return link && link.metadata?.company === companyId ? link : null
}

async function patchLink(
  ctx: ConnectorContext,
  entity: string,
  id: string,
  link: LinkRecord,
  patch: Record<string, unknown>
): Promise<void> {
  await ctx.links.set(entity, id, {
    remoteId: link.remoteId,
    remoteUrl: link.remoteUrl,
    checksum: link.checksum,
    metadata: { ...(link.metadata ?? {}), ...patch },
  })
}

function paymentVouchersOn(link: LinkRecord): number[] {
  const p = link.metadata?.payments
  return Array.isArray(p) ? p.filter((x): x is number => typeof x === 'number') : []
}

/* ---------- customers ---------- */

/**
 * A customer Tripletex already has for this one, so the books do not get a
 * second. A business is known by its organisation number. A person is
 * matched on the name, and only when the email agrees or neither side has an
 * email to tell two people of the same name apart.
 */
async function findCustomer(
  ctx: ConnectorContext,
  body: Record<string, unknown>
): Promise<TxCustomer | null> {
  const fields = 'id,name,email,organizationNumber,isInactive'
  if (typeof body.organizationNumber === 'string') {
    const found = await list<TxCustomer>(ctx, '/customer', {
      organizationNumber: body.organizationNumber,
      fields,
    })
    const active = found.filter((c) => !c.isInactive)
    if (active[0]) return active[0]
  }
  const name = normalName(String(body.name ?? ''))
  if (!name) return null
  if (typeof body.email === 'string') {
    const found = await list<TxCustomer>(ctx, '/customer', { email: body.email, fields })
    return (
      found.find(
        (c) =>
          !c.isInactive &&
          normalName(c.name) === name &&
          (c.email ?? '').toLowerCase() === String(body.email).toLowerCase()
      ) ?? null
    )
  }
  const found = await list<TxCustomer>(ctx, '/customer', {
    customerName: String(body.name),
    fields,
  })
  return found.find((c) => !c.isInactive && normalName(c.name) === name && !c.email) ?? null
}

async function walkInCustomer(ctx: ConnectorContext, companyId: number): Promise<number> {
  const known = stateOf(ctx).walkIn
  if (known?.companyId === companyId) return known.customerId
  const found = await list<TxCustomer>(ctx, '/customer', {
    customerName: WALK_IN_NAME,
    fields: 'id,name,isInactive',
  })
  const existing = found.find(
    (c) => !c.isInactive && normalName(c.name) === normalName(WALK_IN_NAME)
  )
  const customerId =
    existing?.id ??
    (
      await read<TxCustomer>(ctx, '/customer', {
        method: 'POST',
        body: { name: WALK_IN_NAME, isPrivateIndividual: true },
      })
    ).id
  await ctx.saveState({ walkIn: { companyId, customerId } })
  return customerId
}

/**
 * Tripletex's id for a customer, creating or updating as needed. One found
 * there is left as the bookkeeper has it until the workshop edits the
 * customer here.
 */
async function ensureCustomer(
  ctx: ConnectorContext,
  companyId: number,
  c: AccountingCustomer | null,
  settings: Settings
): Promise<number> {
  if (!c) return walkInCustomer(ctx, companyId)
  const body = buildCustomer(c)
  const checksum = checksumOf(body)
  const link = await linkFor(ctx, companyId, CUSTOMER_ENTITY, c.id)
  if (link) {
    if (link.checksum === checksum || !settings.updateContacts) return Number(link.remoteId)
    try {
      await read<TxCustomer>(ctx, `/customer/${link.remoteId}`, {
        method: 'PUT',
        body: buildCustomerUpdate(c),
      })
      await ctx.links.set(CUSTOMER_ENTITY, c.id, { ...link, checksum })
      return Number(link.remoteId)
    } catch (err) {
      if (isNotFound(err)) {
        // Deleted in Tripletex: found or made again below.
      } else if (err instanceof TripletexError && (err.status === 422 || err.status === 403)) {
        // Tripletex keeps the customer as it is when the connection may not
        // change customers there. The invoice still goes in, under the
        // customer Tripletex has; the bookkeeper hears about it once per change.
        if (link.metadata?.refused !== checksum) {
          await ctx.log(
            'warn',
            `${customerName(c)} changed here, but Tripletex did not take the change: ${err.message}. Update the customer in Tripletex, or give the integration access to change customers there.`
          )
          await ctx.links.set(CUSTOMER_ENTITY, c.id, {
            ...link,
            metadata: { ...(link.metadata ?? {}), refused: checksum },
          })
        }
        return Number(link.remoteId)
      } else {
        throw err
      }
    }
  }
  const existing = await findCustomer(ctx, body)
  const customerId =
    existing?.id ?? (await read<TxCustomer>(ctx, '/customer', { method: 'POST', body })).id
  await ctx.links.set(CUSTOMER_ENTITY, c.id, {
    remoteId: String(customerId),
    // A customer found there keeps the bookkeeper's details until the
    // customer is edited here, which changes this checksum.
    checksum,
    metadata: { company: companyId, reused: Boolean(existing) },
  })
  return customerId
}

/* ---------- invoices ---------- */

/** Why the invoice stays out of the books, or null when it goes. */
function whyNotEligible(inv: AccountingInvoice, s: Settings, tz: string): string | null {
  if (!s.pushInvoices) return 'invoice push switched off'
  if (!inv.invoiceNumber) return 'no invoice number'
  const issued = Boolean(inv.issuedAt) || (s.pushOnComplete && inv.status === 'completed')
  if (!issued) return 'not issued yet'
  if (!inv.issuedAt && inv.awaitingReference) return 'waiting for the customer reference / PO'
  if (s.startDate && zonedDayKey(inv.invoiceDate, tz) < s.startDate) {
    return 'dated before the start date'
  }
  if (toCents(inv.totalAmount) <= 0) return 'no amount to book'
  return null
}

/** The later of two day keys. */
function later(a: string, b: string): string {
  return a > b ? a : b
}

async function readInvoice(ctx: ConnectorContext, invoiceId: string | number): Promise<TxInvoice> {
  return read<TxInvoice>(ctx, `/invoice/${invoiceId}`, { query: { fields: INVOICE_FIELDS } })
}

function hasPayments(remote: TxInvoice): boolean {
  if (paymentsOn(remote, new Set()).length > 0) return true
  const amount = toCents(remote.amount ?? 0)
  const outstanding = toCents(remote.amountOutstanding ?? remote.amount ?? 0)
  return outstanding < amount
}

/** Today on the workshop's calendar, and never before the invoice's own date. */
function creditDay(ctx: ConnectorContext, remote: TxInvoice): string {
  const today = zonedDayKey(new Date(), ctx.timezone)
  return remote.invoiceDate && remote.invoiceDate > today ? remote.invoiceDate : today
}

/** A credit note for the whole invoice, kept in Tripletex and not sent to the customer. */
async function creditInvoice(
  ctx: ConnectorContext,
  remote: TxInvoice,
  comment: string
): Promise<void> {
  await call(ctx, `/invoice/${remote.id}/:createCreditNote`, {
    method: 'PUT',
    query: { date: creditDay(ctx, remote), comment, sendToCustomer: false },
  })
}

/** The record is gone or cancelled: credit the invoice unless money was taken against it. */
async function retireInvoice(
  ctx: ConnectorContext,
  companyId: number,
  serviceRecordId: string,
  why: 'deleted' | 'cancelled'
): Promise<JobOutcome> {
  const link = await linkFor(ctx, companyId, INVOICE_ENTITY, serviceRecordId)
  if (!link) return { summary: 'nothing to do' }
  const number = String(link.metadata?.invoiceNumber ?? link.remoteId)
  if (why === 'deleted' && !settingsOf(ctx).creditOnDelete) {
    await ctx.links.remove(INVOICE_ENTITY, serviceRecordId)
    return { summary: `invoice ${number} left in Tripletex` }
  }
  try {
    const remote = await readInvoice(ctx, link.remoteId)
    if (remote.isCredited) {
      await ctx.links.remove(INVOICE_ENTITY, serviceRecordId)
      return { summary: 'already credited in Tripletex' }
    }
    if (hasPayments(remote)) {
      await ctx.log(
        'warn',
        `Invoice ${number} was ${why} here but has payments in Tripletex; it is left as it is there. Credit it or refund the payment in Tripletex by hand.`
      )
      await ctx.links.remove(INVOICE_ENTITY, serviceRecordId)
      return { summary: 'left in Tripletex, has payments' }
    }
    await creditInvoice(
      ctx,
      remote,
      why === 'cancelled' ? 'Cancelled in Torqvoice' : 'Deleted in Torqvoice'
    )
    await ctx.links.remove(INVOICE_ENTITY, serviceRecordId)
    return { summary: `invoice ${number} credited` }
  } catch (err) {
    if (!isNotFound(err)) throw err
    await ctx.links.remove(INVOICE_ENTITY, serviceRecordId)
    return { summary: 'already gone from Tripletex' }
  }
}

/**
 * An invoice Tripletex already holds under this number: this one from an
 * earlier push whose link was lost when date and total agree, or another
 * invoice that has the number.
 */
async function invoiceWithNumber(
  ctx: ConnectorContext,
  number: number,
  day: string
): Promise<TxInvoice | null> {
  const found = await list<TxInvoice>(ctx, '/invoice', {
    invoiceNumber: number,
    invoiceDateFrom: '2000-01-01',
    invoiceDateTo: dayAfter(later(day, zonedDayKey(new Date(), 'UTC'))),
    fields: INVOICE_FIELDS,
  })
  return found.find((i) => !i.isCreditNote) ?? null
}

/**
 * Read a new invoice back and hold what Tripletex booked against what was
 * billed. Tripletex works out the VAT itself, so this is the only way to
 * know that the books carry the invoice the customer holds.
 */
async function confirmInvoice(
  ctx: ConnectorContext,
  remote: TxInvoice,
  inv: AccountingInvoice
): Promise<string | null> {
  const booked = bookedTotals(remote)
  if (!booked) return null
  const billed = billedTotals(inv)
  if (booked.gross === billed.gross && booked.vat === billed.vat) {
    return `${money(billed.gross)} with ${money(billed.vat)} VAT confirmed in Tripletex`
  }
  const roundoff = toCents(remote.amountRoundoff ?? 0)
  await ctx.log(
    'warn',
    `Invoice ${inv.invoiceNumber}: Tripletex booked ${money(booked.gross)} with ${money(booked.vat)} VAT, the invoice here is ${money(billed.gross)} with ${money(billed.vat)} VAT${roundoff ? ` (Tripletex rounded off ${money(roundoff)}; check the rounding setting under invoice settings in Tripletex)` : ''}`,
    { tripletex: booked, torqvoice: billed }
  )
  return 'amounts differ in Tripletex'
}

/** The invoice the customer received, filed on the invoice's voucher. */
async function attachToVoucher(
  ctx: ConnectorContext,
  voucherId: number,
  inv: AccountingInvoice,
  pdf: { buffer: Uint8Array } | null
): Promise<boolean> {
  try {
    if (!pdf) return false
    // Tripletex has answered an upload with 408 once and taken the same file
    // the next time, so a timed-out upload is tried once more.
    for (let attempt = 0; ; attempt++) {
      const form = new FormData()
      form.set('file', pdfBlob(pdf), pdfName(inv))
      try {
        await call(ctx, `/ledger/voucher/${voucherId}/attachment`, { method: 'POST', form })
        return true
      } catch (err) {
        if (attempt > 0 || !(err instanceof TripletexError) || err.status !== 408) throw err
      }
    }
  } catch (err) {
    await ctx.log(
      'warn',
      `Invoice ${inv.invoiceNumber} is in Tripletex but its PDF could not be attached: ${err instanceof Error ? err.message : String(err)}`
    )
    return false
  }
}

function pdfName(inv: AccountingInvoice): string {
  return `${String(inv.invoiceNumber).replace(/[^\w.-]+/g, '_')}.pdf`
}

function pdfBlob(pdf: { buffer: Uint8Array }): Blob {
  return new Blob([pdf.buffer as BlobPart], { type: 'application/pdf' })
}

async function loadPdf(ctx: ConnectorContext, inv: AccountingInvoice) {
  try {
    return await loadInvoicePdfForAccounting(ctx.connection.organizationId, inv.id)
  } catch (err) {
    await ctx.log(
      'warn',
      `The PDF of invoice ${inv.invoiceNumber} could not be made: ${err instanceof Error ? err.message : String(err)}`
    )
    return null
  }
}

/**
 * A new invoice in Tripletex, booked and never sent from there: Torqvoice
 * delivers the invoice itself, by email or EHF, and a second copy from
 * Tripletex would reach the customer, or their books, twice.
 */
async function createInvoice(
  ctx: ConnectorContext,
  body: Record<string, unknown>,
  inv: AccountingInvoice
): Promise<TxInvoice> {
  try {
    return await read<TxInvoice>(ctx, '/invoice', {
      method: 'POST',
      query: { sendToCustomer: false },
      body,
    })
  } catch (err) {
    // Tripletex's reason alone rarely says which figure it objects to; the
    // lines that were sent go in the log beside it.
    if (err instanceof TripletexError) {
      await ctx.log('warn', `Tripletex refused invoice ${inv.invoiceNumber}`, {
        invoiceNumber: body.invoiceNumber,
        lines: (body.orders as { orderLines?: unknown }[])[0]?.orderLines,
      })
    }
    throw err
  }
}

/**
 * The VAT codes the invoice is booked under, or why it cannot be sent: a
 * rate with no Norwegian code, or a sale without VAT in a company that has
 * not said which code such sales take.
 */
async function vatCodesFor(
  ctx: ConnectorContext,
  company: CompanyFacts,
  inv: AccountingInvoice,
  settings: Settings
): Promise<{ vatTypeId: number | null; zeroVatTypeId: number | null } | { skip: string }> {
  const types = await vatCatalog(ctx, company.companyId)
  const idOf = (number: string) => types.find((t) => t.number === number)?.id ?? null
  if (outsideVatRegister(company)) {
    if (carriesVat(inv)) {
      await ctx.log(
        'warn',
        `Invoice ${inv.invoiceNumber} was not sent: it carries ${inv.taxRate}% VAT, and the company is not registered for VAT in Tripletex.`
      )
      return { skip: `invoice ${inv.invoiceNumber} not sent, company not VAT registered` }
    }
    return { vatTypeId: null, zeroVatTypeId: settings.zeroVatType ?? idOf(NO_VAT_NUMBER) }
  }
  let vatTypeId: number | null = null
  if (carriesVat(inv)) {
    const number = vatNumberForRate(inv.taxRate)
    vatTypeId = number ? idOf(number) : null
    if (!vatTypeId) {
      await ctx.log(
        'warn',
        `Invoice ${inv.invoiceNumber} was not sent: it carries ${inv.taxRate}% VAT and Tripletex has no output VAT code with that rate (25, 15, 12 or 11.11).`
      )
      return { skip: `invoice ${inv.invoiceNumber} not sent, no VAT code for ${inv.taxRate}%` }
    }
  }
  // A sale without VAT, or a line left out of the VAT, in a registered
  // company: which code is right is the bookkeeper's call, not a guess here.
  const untaxed =
    !carriesVat(inv) || inv.lines.some((line) => !line.taxable && toCents(line.total) !== 0)
  if (untaxed && !settings.zeroVatType) {
    await ctx.log(
      'warn',
      carriesVat(inv)
        ? `Invoice ${inv.invoiceNumber} was not sent: some of its lines carry no VAT. Choose the VAT code for sales without VAT in the integration settings.`
        : `Invoice ${inv.invoiceNumber} was not sent: it carries no VAT. Choose the VAT code for sales without VAT in the integration settings.`
    )
    return {
      skip: `invoice ${inv.invoiceNumber} not sent, VAT code for sales without VAT not chosen`,
    }
  }
  return { vatTypeId, zeroVatTypeId: settings.zeroVatType }
}

/**
 * The invoice under this number was credited in Tripletex, and Tripletex
 * does not give the number out again. The record keeps a link to it so the
 * bookkeeper hears about it once, and the job stops here instead of failing
 * on every run.
 */
async function creditedThere(
  ctx: ConnectorContext,
  companyId: number,
  serviceRecordId: string,
  inv: AccountingInvoice,
  remote: TxInvoice,
  customerId: number
): Promise<JobOutcome> {
  await ctx.log(
    'warn',
    `Invoice ${inv.invoiceNumber} was credited in Tripletex, and Tripletex does not take its number again, so it is not sent again. Enter the correction in Tripletex, or give the invoice a new number here.`
  )
  await ctx.links.set(INVOICE_ENTITY, serviceRecordId, {
    remoteId: String(remote.id),
    checksum: null,
    metadata: {
      company: companyId,
      invoiceNumber: inv.invoiceNumber,
      customerId,
      creditedThere: true,
      payments: [],
    },
  })
  return { summary: `invoice ${inv.invoiceNumber} credited in Tripletex; not sent again` }
}

/**
 * What Tripletex already holds for an invoice with no link here: the same
 * invoice from a push whose link was lost (same date and total, and under
 * Tripletex's numbering our number at the head of its comment), its credited
 * self, another invoice that has the number, or nothing.
 */
async function existingInvoice(
  ctx: ConnectorContext,
  inv: AccountingInvoice,
  body: Record<string, unknown>,
  billed: { gross: number; vat: number },
  number: number
): Promise<
  | { kind: 'none' }
  | { kind: 'taken' }
  | { kind: 'ours'; remote: TxInvoice }
  | { kind: 'credited'; remote: TxInvoice }
> {
  const day = String(body.invoiceDate)
  if (number > 0) {
    const same = await invoiceWithNumber(ctx, number, day)
    if (!same) return { kind: 'none' }
    if (same.isCredited) return { kind: 'credited', remote: same }
    const booked = bookedTotals(same)
    return same.invoiceDate === day && booked?.gross === billed.gross
      ? { kind: 'ours', remote: same }
      : { kind: 'taken' }
  }
  const customerId = (body.customer as { id: number }).id
  const candidates = await list<TxInvoice & { invoiceComment?: string }>(ctx, '/invoice', {
    customerId,
    invoiceDateFrom: day,
    invoiceDateTo: dayAfter(day),
    fields: `${INVOICE_FIELDS},invoiceComment`,
  })
  for (const c of candidates) {
    if (c.isCreditNote || c.isCredited) continue
    if (bookedTotals(c)?.gross !== billed.gross) continue
    if (!(c.invoiceComment ?? '').startsWith(`Torqvoice ${inv.invoiceNumber}`)) continue
    if (await ctx.links.byRemoteId(INVOICE_ENTITY, String(c.id))) continue
    return { kind: 'ours', remote: c }
  }
  return { kind: 'none' }
}

async function pushInvoice(ctx: ConnectorContext, serviceRecordId: string): Promise<JobOutcome> {
  const settings = settingsOf(ctx)
  const company = await companyFacts(ctx)
  const companyId = company.companyId
  const inv = await loadInvoiceForAccounting(ctx.connection.organizationId, serviceRecordId)
  if (!inv) return retireInvoice(ctx, companyId, serviceRecordId, 'deleted')
  if (inv.status === 'cancelled') return retireInvoice(ctx, companyId, serviceRecordId, 'cancelled')
  const skip = whyNotEligible(inv, settings, ctx.timezone)
  if (skip) return { summary: skip }

  const currency = await workshopCurrency(ctx.connection.organizationId)
  if (currency && currency !== CURRENCY) {
    return {
      summary: `not sent: the workshop bills in ${currency} and Tripletex keeps ${CURRENCY}`,
    }
  }

  let number = 0
  if (!settings.tripletexNumbers) {
    const ours = tripletexInvoiceNumber(inv.invoiceNumber)
    if (ours === null) {
      await ctx.log(
        'warn',
        `Invoice ${inv.invoiceNumber} was not sent: Tripletex only takes whole numbers as invoice numbers. Change the Invoice Number Format under Settings, Invoice & Quotes, General to one without letters or dashes, such as {year}, or let Tripletex number the invoices in the integration settings.`
      )
      return { summary: `invoice ${inv.invoiceNumber} not sent, number is not a whole number` }
    }
    number = ours
  }

  const codes = await vatCodesFor(ctx, company, inv, settings)
  if ('skip' in codes) return { summary: codes.skip }

  const customerId = await ensureCustomer(ctx, companyId, inv.customer, settings)
  const orgId = ctx.connection.organizationId
  const body = buildInvoice(inv, {
    customerId,
    invoiceNumber: number,
    vatTypeId: codes.vatTypeId,
    zeroVatTypeId: codes.zeroVatTypeId,
    products: {
      labor: settings.laborProduct,
      parts: settings.partsProduct,
      shopFee: settings.shopFeeProduct,
    },
    departmentId: settings.department,
    reference: settings.reference,
    includeVehicle: settings.includeVehicle,
    includeNotes: settings.includeNotes,
    includePartNumbers: settings.includePartNumbers,
    vehicleLabel: await workshopVehicleLabel(orgId),
    distanceUnit: await workshopDistanceUnit(orgId),
    timezone: ctx.timezone,
  })
  const checksum = checksumOf(body)
  const billed = billedTotals(inv)
  let link = await linkFor(ctx, companyId, INVOICE_ENTITY, serviceRecordId)

  let action = 'unchanged'
  let confirmed: string | null = null
  if (link?.metadata?.creditedThere) {
    // Credited in Tripletex: under our own number it cannot go in again,
    // and the bookkeeper has already heard. Numbered by Tripletex, it goes
    // in again as new.
    if (!settings.tripletexNumbers) {
      return { summary: `invoice ${inv.invoiceNumber} credited in Tripletex; not sent again` }
    }
    await ctx.links.remove(INVOICE_ENTITY, serviceRecordId)
    link = null
  }
  if (link && link.checksum !== checksum) {
    try {
      const remote = await readInvoice(ctx, link.remoteId)
      if (remote.isCredited) {
        if (!settings.tripletexNumbers) {
          return creditedThere(ctx, companyId, serviceRecordId, inv, remote, customerId)
        }
        await ctx.links.remove(INVOICE_ENTITY, serviceRecordId)
        link = null
      } else {
        const differences = invoiceDifferences(remote, body, billed)
        if (differences.length === 0) {
          // Tripletex holds what the invoice says (again): only the record
          // here moves, and an earlier "no longer matches" no longer holds.
          const { stale: _stale, ...metadata } = link.metadata ?? {}
          link = { ...link, checksum, metadata }
          await ctx.links.set(INVOICE_ENTITY, serviceRecordId, link)
        } else if (hasPayments(remote)) {
          // Crediting an invoice that has been paid would leave the money
          // without an invoice. The bookkeeper hears about it once per change.
          if (link.metadata?.stale !== checksum) {
            await ctx.log(
              'warn',
              `Invoice ${inv.invoiceNumber} no longer matches its invoice in Tripletex (${differences.join(', ')}). It has payments there, so it is left as it is; correct it in Tripletex.`
            )
            await patchLink(ctx, INVOICE_ENTITY, serviceRecordId, link, { stale: checksum })
          }
          action = 'left as it is in Tripletex, has payments'
        } else if (settings.tripletexNumbers) {
          await creditInvoice(ctx, remote, 'Changed in Torqvoice')
          await ctx.links.remove(INVOICE_ENTITY, serviceRecordId)
          link = null
          action = 'credited and entered again'
        } else {
          // The changed invoice would need the number the first one has, and
          // Tripletex does not give a number out twice, not even once the
          // invoice that had it is credited ("Fakturanummeret … eksisterer
          // allerede", seen on the test company on 2 Dec 2026). Crediting it
          // would leave nothing in the books under the number the customer holds.
          if (link.metadata?.stale !== checksum) {
            await ctx.log(
              'warn',
              `Invoice ${inv.invoiceNumber} no longer matches its invoice in Tripletex (${differences.join(', ')}). Tripletex cannot change an invoice or take its number again, so it is left as it is; credit it and enter the correction in Tripletex.`
            )
            await patchLink(ctx, INVOICE_ENTITY, serviceRecordId, link, { stale: checksum })
          }
          action = 'left as it is in Tripletex, changed here'
        }
      }
    } catch (err) {
      if (!isNotFound(err)) throw err
      await ctx.links.remove(INVOICE_ENTITY, serviceRecordId)
      link = null
    }
  }

  if (link && link.checksum === checksum && link.metadata?.stale) {
    // The change that made it differ was undone here: Tripletex holds what
    // the invoice says again.
    const { stale: _stale, ...metadata } = link.metadata
    link = { ...link, metadata }
    await ctx.links.set(INVOICE_ENTITY, serviceRecordId, link)
  }

  if (!link) {
    const found = await existingInvoice(ctx, inv, body, billed, number)
    if (found.kind === 'taken') {
      await ctx.log(
        'warn',
        `Tripletex already has an invoice numbered ${number} with another date or total, so invoice ${inv.invoiceNumber} cannot go in under that number. Renumber one of them, or let Tripletex number the invoices in the integration settings.`
      )
      return { summary: `invoice ${inv.invoiceNumber} not sent, number taken in Tripletex` }
    }
    if (found.kind === 'credited') {
      return creditedThere(ctx, companyId, serviceRecordId, inv, found.remote, customerId)
    }
    const metadata = {
      company: companyId,
      invoiceNumber: inv.invoiceNumber,
      customerId,
      // Payments already on an invoice taken over are claimed one by one
      // below, or brought back by the pull; none is known yet.
      payments: [] as number[],
    }
    if (found.kind === 'ours') {
      await ctx.log('info', `Invoice ${inv.invoiceNumber} was already in Tripletex; linked to it`)
      // It may already carry its PDF; it is not filed twice.
      await ctx.links.set(INVOICE_ENTITY, serviceRecordId, {
        remoteId: String(found.remote.id),
        checksum,
        metadata: {
          ...metadata,
          tripletexNumber: found.remote.invoiceNumber ?? null,
          attached: true,
        },
      })
      if (action === 'unchanged') action = 'linked'
    } else {
      const made = await createInvoice(ctx, body, inv)
      // The link is written before anything else can fail, so a retry finds
      // this invoice instead of booking it a second time.
      await ctx.links.set(INVOICE_ENTITY, serviceRecordId, {
        remoteId: String(made.id),
        checksum,
        metadata: { ...metadata, tripletexNumber: made.invoiceNumber ?? null, attached: false },
      })
      const remote = await readInvoice(ctx, made.id)
      confirmed = await confirmInvoice(ctx, remote, inv)
      if (action === 'unchanged') action = 'created'
    }
    link = await linkFor(ctx, companyId, INVOICE_ENTITY, serviceRecordId)
  }
  if (!link)
    throw new Error('The invoice was saved in Tripletex but its link could not be read back')

  // Filed now, or on the next run when an earlier one stopped short of it.
  if (settings.attachPdf && link.metadata?.attached === false) {
    const remote = await readInvoice(ctx, link.remoteId)
    const pdf = await loadPdf(ctx, inv)
    if (remote.voucher?.id && pdf && (await attachToVoucher(ctx, remote.voucher.id, inv, pdf))) {
      await patchLink(ctx, INVOICE_ENTITY, serviceRecordId, link, { attached: true })
      link = (await linkFor(ctx, companyId, INVOICE_ENTITY, serviceRecordId)) ?? link
    } else {
      confirmed = [confirmed, 'PDF not attached'].filter(Boolean).join(', ')
    }
  }

  let paymentsPushed = 0
  if (settings.pushPayments && !link.metadata?.stale) {
    for (const p of inv.payments) {
      if (await linkFor(ctx, companyId, PAYMENT_ENTITY, p.id)) continue
      if (await pushPaymentRow(ctx, companyId, p, link)) paymentsPushed++
    }
    if (settings.manualPaidAsPayment && inv.manuallyPaid) {
      if (await settleByHand(ctx, companyId, inv, link)) paymentsPushed++
    }
  }
  const summary = [
    `invoice ${inv.invoiceNumber} ${action}`,
    confirmed,
    paymentsPushed ? `${paymentsPushed} payments recorded` : null,
  ]
    .filter(Boolean)
    .join(', ')
  return { summary }
}

/* ---------- payments ---------- */

/** The payment type a payment goes under: the one for its method, the default, or the company's first. */
async function paymentTypeFor(
  ctx: ConnectorContext,
  companyId: number,
  p: Pick<AccountingPayment, 'method' | 'provider'> | null
): Promise<number> {
  const s = settingsOf(ctx)
  const key = p ? methodPaymentTypeKey(p) : null
  const chosen = (key && s[key]) || s.paymentType
  if (chosen) return chosen
  const known = stateOf(ctx).defaultPaymentType
  if (known?.companyId === companyId) return known.id
  const types = await list<TxPaymentType>(ctx, '/invoice/paymentType', {
    fields: 'id,description',
  })
  const first = types[0]
  if (!first) {
    throw new Error(
      'Tripletex has no payment type to record payments with; add one in Tripletex or choose one in the integration settings'
    )
  }
  await ctx.saveState({ defaultPaymentType: { companyId, id: first.id } })
  return first.id
}

/**
 * Register a payment on the invoice and remember the voucher Tripletex made
 * for it, which is what is reversed if the payment is deleted here.
 */
async function recordPayment(
  ctx: ConnectorContext,
  companyId: number,
  input: {
    entityId: string
    serviceRecordId: string
    amount: number
    date: Date
    paymentTypeId: number
    manual?: true
  },
  invoiceLink: LinkRecord
): Promise<boolean> {
  const before = await readInvoice(ctx, invoiceLink.remoteId)
  const day = zonedDayKey(input.date, ctx.timezone)
  const remember = async (voucherId: number | null) => {
    await ctx.links.set(PAYMENT_ENTITY, input.entityId, {
      remoteId: voucherId ? String(voucherId) : `unknown-${input.entityId}`,
      metadata: {
        company: companyId,
        createdByUs: true,
        serviceRecordId: input.serviceRecordId,
        invoiceId: invoiceLink.remoteId,
        ...(input.manual && { manual: true }),
      },
    })
    if (!voucherId) return
    const current = await linkFor(ctx, companyId, INVOICE_ENTITY, input.serviceRecordId)
    if (current) {
      await patchLink(ctx, INVOICE_ENTITY, input.serviceRecordId, current, {
        payments: [...paymentVouchersOn(current).filter((v) => v !== voucherId), voucherId],
      })
    }
  }

  // A payment of this amount on this day that nothing here is linked to yet
  // is this one, registered by a run that stopped before it could say so.
  // Claimed, not registered a second time.
  for (const there of paymentsOn(before, new Set())) {
    if (there.amount !== toCents(input.amount) || there.date !== day) continue
    if (await ctx.links.byRemoteId(PAYMENT_ENTITY, String(there.voucherId))) continue
    await remember(there.voucherId)
    return true
  }

  const owed = toCents(before.amountOutstanding ?? 0)
  // Tripletex can round an invoice to whole kroner, which leaves up to
  // 49 øre less owed than was billed; a payment of the billed amount still
  // settles it.
  const slack = Math.max(ROUNDING_SLACK, Math.abs(toCents(before.amountRoundoff ?? 0)))
  let cents = toCents(input.amount)
  if (cents > owed) {
    if (cents - owed > slack) {
      await ctx.log(
        'warn',
        `A payment of ${money(cents)} on invoice ${String(invoiceLink.metadata?.invoiceNumber ?? '')} is more than Tripletex shows as owed (${money(Math.max(0, owed))}); it was not recorded in Tripletex`
      )
      return false
    }
    cents = owed
  }
  if (cents <= 0) return false
  const known = new Set(paymentsOn(before, new Set()).map((p) => p.voucherId))
  await call(ctx, `/invoice/${invoiceLink.remoteId}/:payment`, {
    method: 'PUT',
    query: {
      paymentDate: day,
      paymentTypeId: input.paymentTypeId,
      paidAmount: fromCents(cents).toFixed(2),
    },
  })
  const after = await readInvoice(ctx, invoiceLink.remoteId)
  const voucherId = paymentsOn(after, new Set()).find((p) => !known.has(p.voucherId))?.voucherId
  if (!voucherId) {
    await ctx.log(
      'warn',
      `The payment on invoice ${String(invoiceLink.metadata?.invoiceNumber ?? '')} was recorded in Tripletex, but its voucher could not be found; deleting it here will not reverse it there`
    )
  }
  await remember(voucherId ?? null)
  return true
}

async function pushPaymentRow(
  ctx: ConnectorContext,
  companyId: number,
  p: AccountingPayment,
  invoiceLink: LinkRecord
): Promise<boolean> {
  // Money handed back is not a payment on the invoice; Tripletex books that its own way.
  if (toCents(p.amount) <= 0) return false
  return recordPayment(
    ctx,
    companyId,
    {
      entityId: p.id,
      serviceRecordId: p.serviceRecordId,
      amount: p.amount,
      date: p.date,
      paymentTypeId: await paymentTypeFor(ctx, companyId, p),
    },
    invoiceLink
  )
}

/**
 * An invoice marked paid by hand has no payment row here, so Tripletex would
 * show it open forever. When the workshop asks for it, one payment for
 * whatever Tripletex still shows as owed closes it, once.
 */
async function settleByHand(
  ctx: ConnectorContext,
  companyId: number,
  inv: AccountingInvoice,
  invoiceLink: LinkRecord
): Promise<boolean> {
  const entityId = `manual:${inv.id}`
  if (await linkFor(ctx, companyId, PAYMENT_ENTITY, entityId)) return false
  const remote = await readInvoice(ctx, invoiceLink.remoteId)
  const owed = toCents(remote.amountOutstanding ?? 0)
  if (!(owed > 0) || remote.isCredited) return false
  return recordPayment(
    ctx,
    companyId,
    {
      entityId,
      serviceRecordId: inv.id,
      amount: fromCents(owed),
      date: inv.issuedAt ?? new Date(),
      paymentTypeId: await paymentTypeFor(ctx, companyId, null),
      manual: true,
    },
    invoiceLink
  )
}

async function pushPayment(ctx: ConnectorContext, paymentId: string): Promise<JobOutcome> {
  const settings = settingsOf(ctx)
  const companyId = (await companyFacts(ctx)).companyId
  const p = await loadPaymentForAccounting(ctx.connection.organizationId, paymentId)
  const link = await linkFor(ctx, companyId, PAYMENT_ENTITY, paymentId)
  if (!p) {
    if (!link) return { summary: 'nothing to do' }
    const serviceRecordId = String(link.metadata?.serviceRecordId ?? '')
    await ctx.links.remove(PAYMENT_ENTITY, paymentId)
    if (link.metadata?.createdByUs !== true) {
      // A payment Tripletex made and this app then deleted stays in Tripletex.
      return { summary: 'payment came from Tripletex; left there' }
    }
    if (link.metadata?.reversedThere === true) return { summary: 'already reversed in Tripletex' }
    const voucherId = Number(link.remoteId)
    if (!Number.isInteger(voucherId)) {
      await ctx.log(
        'warn',
        'A payment deleted here could not be reversed in Tripletex: its voucher is not known. Reverse it there by hand.'
      )
      return { summary: 'payment not reversed, voucher unknown' }
    }
    try {
      await call(ctx, `/ledger/voucher/${voucherId}/:reverse`, {
        method: 'PUT',
        query: { date: zonedDayKey(new Date(), ctx.timezone) },
      })
    } catch (err) {
      if (!isNotFound(err)) throw err
    }
    const invoiceLink = await linkFor(ctx, companyId, INVOICE_ENTITY, serviceRecordId)
    if (invoiceLink) {
      await patchLink(ctx, INVOICE_ENTITY, serviceRecordId, invoiceLink, {
        payments: paymentVouchersOn(invoiceLink).filter((v) => v !== voucherId),
      })
    }
    return { summary: 'payment reversed' }
  }
  if (link) return { summary: 'unchanged' }
  if (!settings.pushPayments) return { summary: 'payments not sent' }

  // The payment needs its invoice in Tripletex first; pushing the invoice
  // also records every payment on it, this one included.
  const outcome = await pushInvoice(ctx, p.serviceRecordId)
  if (await linkFor(ctx, companyId, PAYMENT_ENTITY, paymentId))
    return { summary: 'payment recorded' }
  return { summary: `payment not recorded: ${outcome.summary ?? 'invoice not in Tripletex'}` }
}

/* ---------- customers on edit ---------- */

async function pushCustomer(ctx: ConnectorContext, customerId: string): Promise<JobOutcome> {
  const settings = settingsOf(ctx)
  if (!settings.updateContacts) return { summary: 'customer updates switched off' }
  const companyId = (await companyFacts(ctx)).companyId
  const link = await linkFor(ctx, companyId, CUSTOMER_ENTITY, customerId)
  // Customers reach Tripletex with their first invoice; an edit before that is nothing yet.
  if (!link) return { summary: 'not in Tripletex yet' }
  const c = await loadCustomerForAccounting(ctx.connection.organizationId, customerId)
  if (!c) return { summary: 'customer gone' }
  await ensureCustomer(ctx, companyId, c, settings)
  return { summary: 'customer updated' }
}

/* ---------- pull ---------- */

/**
 * Payments registered in Tripletex against invoices this app sent are
 * recorded here, and ones reversed there are removed again. Tripletex has no
 * change feed for invoices, so every invoice still open, or settled within
 * the last 30 days, is read again in batches by id.
 */
async function pullChanges(ctx: ConnectorContext): Promise<JobOutcome> {
  const settings = settingsOf(ctx)
  if (!settings.pullPayments) return { summary: 'pull switched off' }
  const companyId = (await companyFacts(ctx)).companyId
  const orgId = ctx.connection.organizationId

  const watched: (LinkRecord & { entityId: string })[] = []
  for (const remoteId of await ctx.links.remoteIds(INVOICE_ENTITY)) {
    const link = await ctx.links.byRemoteId(INVOICE_ENTITY, remoteId)
    if (!link || link.metadata?.company !== companyId) continue
    const settledAt = link.metadata?.settledAt
    if (typeof settledAt === 'string' && Date.now() - Date.parse(settledAt) > SETTLED_WATCH_MS) {
      continue
    }
    watched.push(link)
  }
  if (watched.length === 0) return { summary: 'no open invoices' }

  let types: TxPaymentType[] | null = null
  const methodOf = async (paymentTypeId: number | null) => {
    if (!paymentTypeId) return 'transfer'
    types ??= await list<TxPaymentType>(ctx, '/invoice/paymentType', {
      fields: 'id,description,debitAccount(id,number)',
    }).catch(() => [])
    return localPaymentMethod(types.find((t) => t.id === paymentTypeId))
  }

  let recorded = 0
  let removed = 0
  const tomorrow = dayAfter(zonedDayKey(new Date(), 'UTC'))
  for (let i = 0; i < watched.length; i += PULL_BATCH) {
    const batch = watched.slice(i, i + PULL_BATCH)
    const remotes = await list<TxInvoice>(ctx, '/invoice', {
      id: batch.map((l) => l.remoteId).join(','),
      invoiceDateFrom: '2000-01-01',
      invoiceDateTo: tomorrow,
      fields: INVOICE_FIELDS,
    })
    const byId = new Map(remotes.map((r) => [String(r.id), r]))
    for (const link of batch) {
      const remote = byId.get(link.remoteId)
      const number = String(link.metadata?.invoiceNumber ?? link.remoteId)
      if (!remote) continue
      if (remote.isCredited) {
        // Credited there: no payments to follow, and an edit here enters it again.
        if (!link.metadata?.settledAt) {
          await patchLink(ctx, INVOICE_ENTITY, link.entityId, link, {
            settledAt: new Date().toISOString(),
          })
        }
        continue
      }
      const there = paymentsOn(remote, new Set())
      const thereIds = new Set(there.map((p) => p.voucherId))
      let onInvoice = paymentVouchersOn(link)

      for (const voucherId of onInvoice.filter((v) => !thereIds.has(v))) {
        const paymentLink = await ctx.links.byRemoteId(PAYMENT_ENTITY, String(voucherId))
        if (paymentLink?.metadata?.createdByUs === true) {
          await ctx.log(
            'warn',
            `A payment on invoice ${number} was reversed in Tripletex; it is kept here`
          )
          // The link stays, marked, so the payment is not registered again
          // on the next push of the invoice.
          await ctx.links.set(PAYMENT_ENTITY, paymentLink.entityId, {
            remoteId: paymentLink.remoteId,
            remoteUrl: paymentLink.remoteUrl,
            checksum: paymentLink.checksum,
            metadata: { ...(paymentLink.metadata ?? {}), reversedThere: true },
          })
        } else if (paymentLink) {
          if (await removePulledPayment(orgId, paymentLink.entityId, PROVIDER)) removed++
          await ctx.links.remove(PAYMENT_ENTITY, paymentLink.entityId)
        }
      }
      onInvoice = onInvoice.filter((v) => thereIds.has(v))

      for (const p of there) {
        if (onInvoice.includes(p.voucherId)) continue
        if (await ctx.links.byRemoteId(PAYMENT_ENTITY, String(p.voucherId))) {
          onInvoice.push(p.voucherId)
          continue
        }
        const made = await recordPulledPayment(orgId, {
          serviceRecordId: link.entityId,
          amount: fromCents(p.amount),
          date: p.date ? new Date(`${p.date}T12:00:00Z`) : new Date(),
          method: await methodOf(p.paymentTypeId),
          provider: PROVIDER,
          externalId: String(p.voucherId),
          note: 'Recorded in Tripletex',
        })
        if (!made) continue
        await ctx.links.set(PAYMENT_ENTITY, made.id, {
          remoteId: String(p.voucherId),
          metadata: {
            company: companyId,
            createdByUs: false,
            serviceRecordId: link.entityId,
            invoiceId: link.remoteId,
          },
        })
        onInvoice.push(p.voucherId)
        if (made.created) recorded++
      }

      const settled =
        typeof remote.amountOutstanding === 'number' && toCents(remote.amountOutstanding) <= 0
      const settledAt = settled
        ? (typeof link.metadata?.settledAt === 'string' && link.metadata.settledAt) ||
          new Date().toISOString()
        : null
      await patchLink(ctx, INVOICE_ENTITY, link.entityId, link, {
        payments: onInvoice,
        settledAt,
      })
    }
  }

  const parts = [
    recorded ? `${recorded} payments recorded` : null,
    removed ? `${removed} payments removed` : null,
  ].filter(Boolean)
  return { summary: parts.length ? parts.join(', ') : 'no changes' }
}

/* ---------- connector ---------- */

interface TxClient {
  id: number
  name?: string
  organizationNumber?: string
}

/** Run with the connection pointed at one company, whatever the settings say. */
async function withCompany<T>(
  ctx: ConnectorContext,
  company: string,
  run: () => Promise<T>
): Promise<T> {
  const settings = ctx.connection.settings
  ctx.connection.settings = { ...settings, companyId: company }
  try {
    return await run()
  } finally {
    ctx.connection.settings = settings
  }
}

function entityId(payload: Record<string, unknown>): string | null {
  return typeof payload.entityId === 'string' ? payload.entityId : null
}

function label(name: string | undefined, number: string | undefined, id: number): string {
  return [number, name].filter(Boolean).join(' ') || String(id)
}

export const connector: ConnectorServer = {
  manifest,
  /**
   * A read is always safe to repeat. A write that failed with a 5xx or got
   * no answer may still have been done in Tripletex (an invoice, a payment,
   * a credit note), so it is not sent again blind: the job fails, and its
   * next run looks for what is already there before writing. A 429 was
   * turned away before anything was done, so it is retried.
   */
  shouldRetry(status, _body, method) {
    return method === 'GET' || status === 429
  },
  /** The company the consent was given for. */
  async identify(ctx) {
    const me = await read<TxWhoAmI>(ctx, '/token/session/>whoAmI', {
      query: { fields: 'companyId,company(id,name,organizationNumber)' },
    })
    const companyId = me.companyId ?? me.company?.id
    // whoAmI leaves the company out without access to company details; the
    // company itself answers with its name and organisation number.
    let company = me.company ?? null
    if (companyId && !company?.name) {
      company = await read<NonNullable<TxWhoAmI['company']>>(ctx, `/company/${companyId}`, {
        query: { fields: 'id,name,organizationNumber' },
      }).catch(() => null)
    }
    return {
      id: `tripletex-${companyId ?? ctx.connection.id}`,
      name:
        [company?.name, company?.organizationNumber].filter(Boolean).join(', ') ||
        (companyId ? `Tripletex company ${companyId}` : 'Tripletex'),
    }
  },
  async test(ctx) {
    try {
      await read<TxWhoAmI>(ctx, '/token/session/>whoAmI', { query: { fields: 'companyId' } })
      return { ok: true }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  },
  remoteOptions: {
    /**
     * The token owner's own company and the client companies it can log in
     * to, for an accountant's token. Asked only when connecting with a token.
     */
    async companies(ctx) {
      const own = await withCompany(ctx, '0', () =>
        read<TxWhoAmI>(ctx, '/token/session/>whoAmI', {
          query: { fields: 'companyId,company(id,name,organizationNumber)' },
        })
      )
      const clients = await withCompany(ctx, '0', () =>
        list<TxClient>(ctx, '/company/>withLoginAccess', { fields: 'id,name,organizationNumber' })
      ).catch(() => [] as TxClient[])
      const ownId = own.companyId ?? own.company?.id
      const rows: TxClient[] = [
        ...(ownId
          ? [
              {
                id: ownId,
                name: own.company?.name,
                organizationNumber: own.company?.organizationNumber,
              },
            ]
          : []),
        ...clients.filter((c) => c.id !== ownId),
      ]
      return rows.map((c) => ({
        value: String(c.id),
        label: [c.name ?? String(c.id), c.organizationNumber].filter(Boolean).join(', '),
      }))
    },
    async products(ctx) {
      const products = await list<TxProduct>(ctx, '/product', {
        isInactive: false,
        fields: 'id,name,number',
      })
      return products
        .sort((a, b) => label(a.name, a.number, a.id).localeCompare(label(b.name, b.number, b.id)))
        .map((p) => ({ value: String(p.id), label: label(p.name, p.number, p.id) }))
    },
    /** Output VAT codes without a rate, for sales without VAT. */
    async zeroVatTypes(ctx) {
      const company = await companyFacts(ctx)
      const types = await vatCatalog(ctx, company.companyId)
      return types
        .filter((t) => t.percentage === 0)
        .sort((a, b) => Number(a.number) - Number(b.number))
        .map((t) => ({ value: String(t.id), label: label(t.name, t.number, t.id) }))
    },
    async departments(ctx) {
      const departments = await list<TxDepartment>(ctx, '/department', {
        fields: 'id,name,departmentNumber,isInactive',
      })
      return departments
        .filter((d) => !d.isInactive)
        .map((d) => ({ value: String(d.id), label: label(d.name, d.departmentNumber, d.id) }))
    },
    async paymentTypes(ctx) {
      const types = await list<TxPaymentType>(ctx, '/invoice/paymentType', {
        fields: 'id,description,debitAccount(id,number,name)',
      })
      return types.map((t) => ({
        value: String(t.id),
        label: [
          t.description ?? String(t.id),
          t.debitAccount?.number ? `(${t.debitAccount.number})` : null,
        ]
          .filter(Boolean)
          .join(' '),
      }))
    },
  },
  jobs: {
    'accounting.invoice': async (ctx, payload) => {
      const id = entityId(payload)
      if (!id) return { summary: 'no record id' }
      return pushInvoice(ctx, id)
    },
    'accounting.payment': async (ctx, payload) => {
      const id = entityId(payload)
      if (!id) return { summary: 'no payment id' }
      return pushPayment(ctx, id)
    },
    'accounting.customer': async (ctx, payload) => {
      const id = entityId(payload)
      if (!id) return { summary: 'no customer id' }
      return pushCustomer(ctx, id)
    },
    'accounting.pull': pullChanges,
  },
}
