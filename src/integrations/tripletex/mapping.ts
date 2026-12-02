/**
 * Torqvoice records as Tripletex entities, and back.
 *
 * Pure functions, so the shape the API receives can be tested without a
 * company. Tripletex works out the VAT of an invoice itself from its lines
 * and their VAT codes, so the lines here carry the invoice's own net (or,
 * when prices include VAT, its own gross) split over them in whole øre, and
 * the connector reads the invoice back to hold Tripletex's figures against
 * the ones the customer was billed.
 */

import type {
  AccountingCustomer,
  AccountingInvoice,
  AccountingLine,
  AccountingPayment,
} from '@/features/integrations/Lib/accounting-sync'
import { allocate, fromCents, organizationNumber, toCents } from '@/integrations/fiken/mapping'
import { taxableBaseFor } from '@/lib/tax'
import { zonedDayKey } from '@/lib/timezone'

export { checksumOf } from '@/features/integrations/Lib/checksum'
export { fromCents, money, organizationNumber, toCents } from '@/integrations/fiken/mapping'

/** Tripletex keeps its books in kroner; an invoice in another currency is not sent. */
export const CURRENCY = 'NOK'
/** The customer counter sales are booked to when no customer was recorded. */
export const WALK_IN_NAME = 'Kontantkunde'
/** Names, emails and line descriptions stop here. */
export const TEXT_MAX = 255
/** Invoice comments, which hold the vehicle and the notes. */
export const COMMENT_MAX = 4000
/** Rows asked for per list call. Tripletex's default page is 1000. */
export const PAGE_SIZE = 1000
/** Invoices read per pull request, by id. */
export const PULL_BATCH = 100
/** Tripletex's invoice number is a 32-bit integer. */
const MAX_INVOICE_NUMBER = 2_147_483_647

/* ---------- where the API is ---------- */

export const PRODUCTION_ORIGIN = 'https://tripletex.no'
export const TEST_ORIGIN = 'https://api-test.tripletex.tech'

/**
 * The Tripletex environment this install talks to: production, unless
 * `TRIPLETEX_API_URL` names the test environment. Only these two hosts are
 * accepted, because the token request carries the app's client secret.
 */
export function tripletexOrigin(value: string | undefined): string {
  if (!value?.trim()) return PRODUCTION_ORIGIN
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.host === new URL(TEST_ORIGIN).host) return TEST_ORIGIN
  } catch {
    // not an address; production
  }
  return PRODUCTION_ORIGIN
}

/* ---------- Tripletex's shapes ---------- */

export interface Ref {
  id: number
}

export interface TxCustomer {
  id: number
  version?: number
  name?: string
  email?: string
  invoiceEmail?: string
  organizationNumber?: string
  phoneNumber?: string
  phoneNumberMobile?: string
  isPrivateIndividual?: boolean
  isInactive?: boolean
}

export interface TxVatType {
  id: number
  number?: string
  name?: string
  percentage?: number
}

export interface TxProduct {
  id: number
  name?: string
  number?: string
  isInactive?: boolean
  vatType?: Ref
}

export interface TxDepartment {
  id: number
  name?: string
  departmentNumber?: string
  isInactive?: boolean
}

export interface TxPaymentType {
  id: number
  description?: string
  debitAccount?: { id: number; number?: number; name?: string }
}

export interface TxPosting {
  id: number
  date?: string
  amount?: number
  type?: string
  /** The payment type, for a payment registered through one of the company's own. */
  postingRuleId?: number
  voucher?: { id: number; reverseVoucher?: Ref | null }
}

export interface TxInvoice {
  id: number
  invoiceNumber?: number
  invoiceDate?: string
  invoiceDueDate?: string
  customer?: Ref
  amount?: number
  amountExcludingVat?: number
  amountRoundoff?: number
  amountOutstanding?: number
  isCredited?: boolean
  isCreditNote?: boolean
  voucher?: Ref
  postings?: TxPosting[]
}

export interface TxWhoAmI {
  employeeId?: number
  companyId?: number
  company?: { id: number; name?: string; organizationNumber?: string }
  employee?: { firstName?: string; lastName?: string; email?: string }
}

export type VatRegistration =
  | 'VAT_NOT_REGISTERED'
  | 'VAT_APPLICANT'
  | 'VAT_REGISTERED'
  | 'VAT_COMPENSATION'

/* ---------- errors ---------- */

/**
 * The sentence Tripletex's error envelope says, with the fields it names.
 * `{status, code, message, developerMessage, validationMessages[{field, message}], requestId}`.
 */
export function errorMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>
    const rows = Array.isArray(parsed.validationMessages)
      ? (parsed.validationMessages as { field?: unknown; message?: unknown }[])
          .map((v) =>
            typeof v?.message === 'string'
              ? typeof v.field === 'string' && v.field
                ? `${v.field}: ${v.message}`
                : v.message
              : null
          )
          .filter(Boolean)
      : []
    const main =
      typeof parsed.message === 'string'
        ? parsed.message
        : typeof parsed.error_description === 'string'
          ? parsed.error_description
          : null
    const text = [main, ...rows].filter(Boolean).join('; ')
    if (text) return text
  } catch {
    // not JSON
  }
  return body.slice(0, 300)
}

/** Tripletex's own code for an error: 6000 not found, 14000 duplicate, 25000 state conflict. */
export function errorCode(body: string): number | null {
  try {
    const code = (JSON.parse(body) as { code?: unknown }).code
    return typeof code === 'number' ? code : null
  } catch {
    return null
  }
}

/* ---------- invoice numbers ---------- */

/**
 * The Torqvoice number as Tripletex can take it: a whole number from 1 up to
 * its 32-bit limit, written as digits only. A number with a prefix or a dash
 * (the default format writes 2026-1043) has no form Tripletex accepts that
 * is the same number, so it gets null rather than a number the customer
 * never saw.
 */
export function tripletexInvoiceNumber(number: string | null): number | null {
  const text = number?.trim() ?? ''
  if (!/^\d+$/.test(text)) return null
  const n = Number(text)
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_INVOICE_NUMBER) return null
  // A leading zero would not survive the trip as a number.
  if (String(n) !== text) return null
  return n
}

/* ---------- customers ---------- */

export function customerName(c: AccountingCustomer): string {
  return c.name.trim().slice(0, TEXT_MAX) || c.company?.trim().slice(0, TEXT_MAX) || WALK_IN_NAME
}

/**
 * The customer as Tripletex stores one. The address stays out: it is one
 * free-text block here, and Tripletex wants street, postcode and city apart.
 * The send method stays out too, so Tripletex's own default for new
 * customers applies.
 */
export function buildCustomer(c: AccountingCustomer): Record<string, unknown> {
  const orgNumber = organizationNumber(c.taxId)
  const business = Boolean(c.company?.trim() || orgNumber)
  return {
    name: customerName(c),
    isPrivateIndividual: !business,
    ...(c.email && { email: c.email.slice(0, TEXT_MAX), invoiceEmail: c.email.slice(0, TEXT_MAX) }),
    ...(orgNumber && { organizationNumber: orgNumber }),
    ...(c.phone && { phoneNumber: c.phone.slice(0, 50) }),
  }
}

/**
 * The customer as an update to the one Tripletex holds. Tripletex keeps a
 * field the PUT leaves out, so a detail cleared here is sent empty. Seen on
 * the test company on 2 Dec 2026: "" and null both clear a field there, and
 * it reads back as "".
 */
export function buildCustomerUpdate(c: AccountingCustomer): Record<string, unknown> {
  return {
    email: '',
    invoiceEmail: '',
    organizationNumber: '',
    phoneNumber: '',
    ...buildCustomer(c),
  }
}

/** Lower case, accents and punctuation gone, single spaces: for telling names apart. */
export function normalName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/* ---------- VAT ---------- */

/**
 * The Norwegian standard VAT code (SAF-T) for an output rate, or null when
 * no code carries it: 3 general 25 %, 31 food 15 %, 33 transport and lodging
 * 12 %, 32 first-hand sale of fish 11.11 %.
 */
export function vatNumberForRate(rate: number): string | null {
  if (Math.abs(rate - 25) < 0.005) return '3'
  if (Math.abs(rate - 15) < 0.005) return '31'
  if (Math.abs(rate - 12) < 0.005) return '33'
  if (Math.abs(rate - 11.11) < 0.005) return '32'
  return null
}

/** The code a company outside the VAT register books every sale with. */
export const NO_VAT_NUMBER = '0'

/** Whether VAT was billed, which is what decides how the invoice is booked. */
export function carriesVat(inv: AccountingInvoice): boolean {
  return toCents(inv.taxAmount) > 0
}

/* ---------- invoices ---------- */

export type ReferenceChoice = 'vehicle' | 'title' | 'invoiceNumber' | 'customerReference' | 'none'

export interface InvoiceOptions {
  customerId: number
  /** Our number, or 0 to let Tripletex number the invoice. */
  invoiceNumber: number
  /** Tripletex's id for the VAT code of taxed lines; null when nothing is taxed. */
  vatTypeId: number | null
  /** Tripletex's id for the VAT code of lines without VAT. */
  zeroVatTypeId: number | null
  products: { labor: number | null; parts: number | null; shopFee: number | null }
  departmentId: number | null
  reference: ReferenceChoice
  includeVehicle: boolean
  includeNotes: boolean
  includePartNumbers: boolean
  vehicleLabel: string
  distanceUnit: string
  timezone: string
}

export function vehicleDescription(inv: AccountingInvoice, distanceUnit: string): string | null {
  if (!inv.vehicle) return null
  const name = [inv.vehicle.year, inv.vehicle.make, inv.vehicle.model].filter(Boolean).join(' ')
  const parts = [
    name,
    inv.vehicle.licensePlate,
    inv.mileage ? `${inv.mileage.toLocaleString('nb-NO')} ${distanceUnit}` : null,
  ]
  return parts.filter(Boolean).join(', ') || null
}

/** The order's Reference field, from the workshop's choice. */
export function referenceFor(inv: AccountingInvoice, choice: ReferenceChoice): string | null {
  const clip = (v: string | null | undefined) => v?.trim().slice(0, TEXT_MAX) || null
  if (choice === 'none') return null
  if (choice === 'invoiceNumber') return clip(inv.invoiceNumber)
  if (choice === 'title') return clip(inv.title)
  if (choice === 'customerReference' && inv.customerReference) return clip(inv.customerReference)
  // The vehicle and plate, and the job title for a job without a vehicle.
  if (!inv.vehicle) return clip(inv.title)
  const name = [inv.vehicle.make, inv.vehicle.model].filter(Boolean).join(' ')
  return clip([inv.vehicle.licensePlate, name].filter(Boolean).join(' '))
}

/**
 * The comment printed on the invoice: our number when Tripletex numbers the
 * invoice, the vehicle and the notes to the customer, as the workshop chose.
 */
export function invoiceComment(inv: AccountingInvoice, o: InvoiceOptions): string | null {
  const parts: string[] = []
  if (o.invoiceNumber === 0 && inv.invoiceNumber) parts.push(`Torqvoice ${inv.invoiceNumber}`)
  const vehicle = o.includeVehicle ? vehicleDescription(inv, o.distanceUnit) : null
  if (vehicle) parts.push(`${o.vehicleLabel}: ${vehicle}`)
  const notes = o.includeNotes ? inv.notes?.trim() : null
  if (notes) parts.push(notes)
  return parts.length ? parts.join('\n').slice(0, COMMENT_MAX) : null
}

/**
 * A quantity times a unit price in whole øre, when Tripletex would get
 * exactly that: the product has no part of an øre to round its own way.
 * Null otherwise.
 */
export function exactOre(quantity: number, unitPrice: number): number | null {
  const q = Math.round(quantity * 10_000)
  const u = Math.round(unitPrice * 10_000)
  if (Math.abs(q / 10_000 - quantity) > 1e-9 || Math.abs(u / 10_000 - unitPrice) > 1e-9) return null
  // Scaled by 10^8: whole øre are the multiples of 10^6.
  const product = BigInt(q) * BigInt(u)
  const scale = BigInt(1_000_000)
  if (product % scale !== BigInt(0)) return null
  return Number(product / scale)
}

function plainNumber(n: number): string {
  return String(Number(n.toFixed(4)))
}

function lineDescription(line: AccountingLine, includePartNumbers: boolean): string {
  const pn = includePartNumbers && line.kind === 'part' ? line.partNumber?.trim() : null
  const text = line.description.trim() || (line.kind === 'part' ? 'Deler' : 'Arbeid')
  return (pn ? `${pn} ${text}` : text).slice(0, TEXT_MAX)
}

function productFor(line: AccountingLine, o: InvoiceOptions): number | null {
  if (line.kind === 'part') return o.products.parts
  if (line.shopFee) return o.products.shopFee ?? o.products.labor
  return o.products.labor
}

export interface OrderLineBody {
  description: string
  count: number
  unitPriceExcludingVatCurrency?: number
  unitPriceIncludingVatCurrency?: number
  vatType?: Ref
  product?: Ref
}

/**
 * The invoice as `POST /invoice` takes it, with its order and lines inline.
 *
 * Torqvoice keeps each line's exact total, rounds the subtotal from their
 * sum and takes the discount off before the VAT. Tripletex has no discount
 * on an invoice, only a percentage per line that it rounds line by line, so
 * the printed net (the gross, when prices include VAT) is split over the
 * lines in whole øre with the discount already taken off, and each line goes
 * as its quantity times its unit price only when that is exactly its share.
 * Otherwise it goes as one unit at its share, with the quantity and price
 * kept in its description. The lines then add up to the printed total.
 */
export function buildInvoice(inv: AccountingInvoice, o: InvoiceOptions): Record<string, unknown> {
  const taxable = carriesVat(inv) && o.vatTypeId !== null
  const gross = toCents(inv.totalAmount)
  const vat = carriesVat(inv) ? toCents(inv.taxAmount) : 0
  // What the lines add up to: the gross when prices include VAT, else the net.
  const linesTotal = inv.taxInclusive ? gross : gross - vat
  const carries = (line: AccountingLine) => taxable && line.taxable
  const vatTypeFor = (line: AccountingLine): Ref | undefined => {
    const id = carries(line) ? o.vatTypeId : o.zeroVatTypeId
    return id === null ? undefined : { id }
  }

  let priced = inv.lines.filter((l) => toCents(l.total) !== 0)
  // An old record with a total and no lines, or lines that cancel out.
  if (priced.length === 0 || priced.reduce((a, l) => a + toCents(l.total), 0) === 0) {
    priced = [
      {
        kind: 'labor',
        description: inv.title?.trim() || `Faktura ${inv.invoiceNumber ?? ''}`.trim(),
        partNumber: null,
        quantity: 1,
        unitPrice: fromCents(linesTotal),
        total: fromCents(linesTotal),
        taxable: true,
      },
    ]
  }
  const taxed = priced.map((l) => carries(l))
  const shares = matchVat(
    splitByVat(inv, priced, taxed, linesTotal),
    taxed,
    carriesVat(inv) ? toCents(inv.taxAmount) : 0,
    inv.taxRate,
    inv.taxInclusive
  )
  const priceKey = inv.taxInclusive
    ? 'unitPriceIncludingVatCurrency'
    : 'unitPriceExcludingVatCurrency'

  const orderLines: OrderLineBody[] = priced.map((line, i) => {
    const description = lineDescription(line, o.includePartNumbers)
    const exact = exactOre(line.quantity, line.unitPrice) === shares[i]
    const product = productFor(line, o)
    const vatType = vatTypeFor(line)
    const body: OrderLineBody = exact
      ? { description, count: line.quantity, [priceKey]: line.unitPrice }
      : {
          description:
            line.quantity === 1 && toCents(line.unitPrice) === shares[i]
              ? description
              : `${description} (${plainNumber(line.quantity)} × ${plainNumber(line.unitPrice)})`.slice(
                  0,
                  TEXT_MAX
                ),
          count: 1,
          [priceKey]: fromCents(shares[i]),
        }
    if (vatType) body.vatType = vatType
    if (product !== null) body.product = { id: product }
    return body
  })

  const day = zonedDayKey(inv.invoiceDate, o.timezone)
  const reference = referenceFor(inv, o.reference)
  const comment = invoiceComment(inv, o)
  const order: Record<string, unknown> = {
    customer: { id: o.customerId },
    orderDate: day,
    deliveryDate: zonedDayKey(inv.serviceDate, o.timezone),
    isPrioritizeAmountsIncludingVat: inv.taxInclusive,
    orderLines,
  }
  if (reference) order.reference = reference
  if (comment) order.invoiceComment = comment
  if (o.departmentId !== null) order.department = { id: o.departmentId }

  return {
    invoiceNumber: o.invoiceNumber,
    invoiceDate: day,
    invoiceDueDate: inv.dueDate ? zonedDayKey(inv.dueDate, o.timezone) : day,
    customer: { id: o.customerId },
    orders: [order],
  }
}

/**
 * The lines' total split over the lines in whole øre, the lines that carry
 * VAT sharing exactly the part of the base Torqvoice charged VAT on
 * (taxableBaseFor, the same figure the invoice's VAT was worked out from)
 * and the others sharing the rest. So the base of every VAT code in
 * Tripletex is the one on the invoice, before any øre is moved for the VAT.
 */
function splitByVat(
  inv: AccountingInvoice,
  lines: AccountingLine[],
  taxed: boolean[],
  linesTotal: number
): number[] {
  const weights = lines.map((l) => toCents(l.total))
  const mixed = taxed.some(Boolean) && taxed.some((t) => !t)
  if (!mixed) return allocate(linesTotal, weights)
  const taxedTotal = toCents(
    taxableBaseFor(fromCents(linesTotal), inv.subtotal, inv.taxableSubtotal)
  )
  const out = new Array<number>(lines.length).fill(0)
  for (const [group, total] of [
    [true, taxedTotal],
    [false, linesTotal - taxedTotal],
  ] as const) {
    const idx = taxed.flatMap((t, i) => (t === group ? [i] : []))
    const parts = allocate(
      total,
      idx.map((i) => weights[i])
    )
    idx.forEach((i, k) => {
      out[i] = parts[k]
    })
  }
  return out
}

/** a / b rounded to the nearest whole number, halves away from zero, in exact integers. */
function roundHalfUp(a: number, b: number): number {
  const sign = Math.sign(a) * Math.sign(b)
  const x = Math.abs(a)
  const y = Math.abs(b)
  return sign * Math.floor((2 * x + y) / (2 * y))
}

/**
 * The VAT Tripletex books for one line, in øre. Seen on the test company on
 * 2 Dec 2026: it works the VAT out line by line, never on the total. Without
 * VAT in the price, a line's VAT is its net times the rate, rounded half up
 * (0.02 at 25 % gets 0.01). With VAT in the price, its net is the gross
 * divided by one plus the rate, rounded half up, and the VAT is the rest
 * (0.11 gets 0.09 net and 0.02 VAT).
 */
export function tripletexLineVat(amount: number, rate: number, inclusive: boolean): number {
  const basis = Math.round(rate * 100)
  if (inclusive) return amount - roundHalfUp(amount * 10_000, 10_000 + basis)
  return roundHalfUp(amount * basis, 10_000)
}

/**
 * Move single øre between lines that carry VAT, keeping their sum, until
 * the VAT Tripletex works out line by line adds up to the VAT on the
 * invoice, which Torqvoice works out on the total. Only lines with VAT trade
 * øre, so the base of each VAT code stays the one on the invoice. Each line
 * stays within a few øre of its share. When no such move exists (one taxed
 * line alone), the shares stay as they were and the read-back after the
 * push says where the books differ.
 */
export function matchVat(
  shares: number[],
  taxed: boolean[],
  vat: number,
  rate: number,
  inclusive: boolean
): number[] {
  const out = [...shares]
  const lineVat = (i: number) => (taxed[i] ? tripletexLineVat(out[i], rate, inclusive) : 0)
  const total = () => out.reduce((sum, _, i) => sum + lineVat(i), 0)
  // Each move brings the VAT closer without passing it, so this ends.
  for (;;) {
    const gap = vat - total()
    if (gap === 0) break
    let moved = false
    search: for (let i = 0; i < out.length; i++) {
      for (let j = 0; j < out.length; j++) {
        if (i === j || !(taxed[i] && taxed[j])) continue
        for (let k = 1; k <= 4; k++) {
          const before = lineVat(i) + lineVat(j)
          out[i] -= k
          out[j] += k
          const change = lineVat(i) + lineVat(j) - before
          if (
            change !== 0 &&
            Math.sign(change) === Math.sign(gap) &&
            Math.abs(change) <= Math.abs(gap)
          ) {
            moved = true
            break search
          }
          out[i] += k
          out[j] -= k
        }
      }
    }
    if (!moved) break
  }
  return out
}

/**
 * What the invoice body would book, in øre: its gross, and its net when
 * prices are without VAT. This is what is held against Tripletex's answer.
 */
export function billedTotals(inv: AccountingInvoice): { gross: number; vat: number } {
  const gross = toCents(inv.totalAmount)
  return { gross, vat: carriesVat(inv) ? toCents(inv.taxAmount) : 0 }
}

/** What Tripletex booked for an invoice, in øre, from its own fields. Null when they are missing. */
export function bookedTotals(remote: TxInvoice): { gross: number; vat: number } | null {
  if (typeof remote.amount !== 'number' || typeof remote.amountExcludingVat !== 'number') {
    return null
  }
  const gross = Math.round(remote.amount * 100)
  // A rounded-off invoice carries the rounding in its amount, not in its VAT.
  const roundoff = Math.round((remote.amountRoundoff ?? 0) * 100)
  return { gross, vat: gross - Math.round(remote.amountExcludingVat * 100) - roundoff }
}

/**
 * How an invoice in Tripletex differs from the one the record would make
 * now, in the things the books are about: date, due date, customer, total
 * and VAT. Empty when Tripletex already holds what the invoice says. The
 * products, VAT code ids and department come from the settings and are left
 * out: a workshop that changes them means its next invoices.
 */
export function invoiceDifferences(
  remote: TxInvoice,
  body: Record<string, unknown>,
  billed: { gross: number; vat: number }
): string[] {
  const out: string[] = []
  if (remote.invoiceDate && remote.invoiceDate !== body.invoiceDate) {
    out.push(`date ${remote.invoiceDate} there, ${String(body.invoiceDate)} here`)
  }
  if (remote.invoiceDueDate && remote.invoiceDueDate !== body.invoiceDueDate) {
    out.push(`due date ${remote.invoiceDueDate} there, ${String(body.invoiceDueDate)} here`)
  }
  const customerId = (body.customer as Ref | undefined)?.id
  if (remote.customer?.id !== undefined && remote.customer.id !== customerId) {
    out.push('another customer')
  }
  const booked = bookedTotals(remote)
  if (booked && booked.gross !== billed.gross) {
    out.push(
      `total ${fromCents(booked.gross).toFixed(2)} there, ${fromCents(billed.gross).toFixed(2)} here`
    )
  }
  if (booked && booked.vat !== billed.vat) {
    out.push(
      `VAT ${fromCents(booked.vat).toFixed(2)} there, ${fromCents(billed.vat).toFixed(2)} here`
    )
  }
  return out
}

/* ---------- payments ---------- */

/** Which payment-method setting a payment from here goes under. */
export function methodPaymentTypeKey(
  p: Pick<AccountingPayment, 'method' | 'provider'>
): 'onlinePaymentType' | 'cashPaymentType' | 'cardPaymentType' | 'transferPaymentType' | null {
  if (p.provider) return 'onlinePaymentType'
  if (p.method === 'cash') return 'cashPaymentType'
  if (p.method === 'card') return 'cardPaymentType'
  if (p.method === 'transfer') return 'transferPaymentType'
  return null
}

/**
 * The payments on an invoice in Tripletex, one per voucher: the postings
 * that take money off what the customer owes, other than the invoice's own
 * voucher and any credit note's. A payment whose voucher has been reversed
 * is gone, and so is the reversal itself.
 */
export function paymentsOn(remote: TxInvoice, skipVouchers: ReadonlySet<number>): RemotePayment[] {
  const byVoucher = new Map<
    number,
    { amount: number; date: string | null; reversed: boolean; paymentTypeId: number | null }
  >()
  for (const p of remote.postings ?? []) {
    const voucherId = p.voucher?.id
    if (!voucherId || voucherId === remote.voucher?.id || skipVouchers.has(voucherId)) continue
    // A credit note lands on the invoice as an invoice posting of its own; it is not a payment.
    if (p.type === 'OUTGOING_INVOICE_CUSTOMER_POSTING') continue
    const entry = byVoucher.get(voucherId) ?? {
      amount: 0,
      date: p.date ?? null,
      reversed: false,
      paymentTypeId: null,
    }
    entry.amount += Math.round((p.amount ?? 0) * 100)
    if (p.voucher?.reverseVoucher?.id) entry.reversed = true
    if (p.postingRuleId) entry.paymentTypeId = p.postingRuleId
    byVoucher.set(voucherId, entry)
  }
  const out: RemotePayment[] = []
  for (const [voucherId, entry] of byVoucher) {
    // A payment lowers the customer's balance: a negative posting on it.
    if (entry.reversed || entry.amount >= 0) continue
    out.push({
      voucherId,
      amount: -entry.amount,
      date: entry.date,
      paymentTypeId: entry.paymentTypeId,
    })
  }
  return out
}

export interface RemotePayment {
  voucherId: number
  /** Øre. */
  amount: number
  date: string | null
  paymentTypeId: number | null
}

/**
 * A Tripletex payment type as one of the app's own methods. In the standard
 * chart 1900 to 1919 is cash in hand and 1920 on is the bank, so a payment
 * into the first is cash and anything else is a transfer.
 */
export function localPaymentMethod(type: TxPaymentType | undefined): string {
  const account = type?.debitAccount?.number
  return typeof account === 'number' && account >= 1900 && account < 1920 ? 'cash' : 'transfer'
}

/** The day after a day key, for the open end of Tripletex's date ranges. */
export function dayAfter(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
}
