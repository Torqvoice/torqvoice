import { roundAsPrinted, roundMoney } from '@/lib/money'
import { calculateTotals } from '@/lib/tax'
import { parseTaxComponentDefinitions } from '@/lib/tax-components'
import {
  type EInvoiceAllowance,
  type EInvoiceLine,
  EInvoiceProblem,
  type EInvoiceTaxSubtotal,
  type EInvoiceTotals,
  type VatCategory,
} from './types'

/**
 * A Torqvoice invoice's amounts in the shape an e-invoice states them.
 *
 * Torqvoice holds one VAT rate per document, a taxable switch per line, one
 * discount on the whole document, and prices that may include VAT. An
 * e-invoice holds net lines, each with a VAT category, a discount per
 * category, and one VAT breakdown per category. The mapping below keeps the
 * printed figures: the total, the VAT and the amount to pay come out of
 * calculateTotals exactly as the PDF prints them, and only the split into
 * lines and categories is derived. The rules it has to meet are BR-CO-10 to
 * BR-CO-16 (totals add up exactly), BR-S-08 and the like (a category's
 * taxable amount is its lines less its discount, exactly), BR-S-09 (its VAT
 * within one unit of taxable × rate) and PEPPOL-EN16931-R120 (a line's
 * amount is quantity × price, within 0.02).
 */

export interface SourceLine {
  kind: 'part' | 'labor' | 'shopFee'
  name: string
  partNumber?: string | null
  /** Parts: the quantity. Labour: the hours. */
  quantity: number
  unit?: string | null
  pricingType?: string | null
  /** As stored: net in exclusive mode, gross in inclusive mode. */
  total: number
  taxable: boolean
}

export interface SourceDocument {
  lines: SourceLine[]
  subtotal: number
  discountAmount: number
  taxRate: number
  taxInclusive: boolean
  taxComponents: unknown
  totalAmount: number
  /** What the customer has paid so far, refunds taken off. */
  paid: number
  manuallyPaid: boolean
}

export interface AmountOptions {
  /** Whether the workshop is registered for VAT (Settings, Tax is on). */
  vatRegistered: boolean
  /** The category for lines without VAT when registered: E (unntatt) or Z (fritatt). */
  untaxedCategory: 'E' | 'Z' | null
  /** In the workshop's language: why E or O lines carry no VAT, and the discount's name. */
  texts: { exempt: string; notSubject: string; discount: string }
  /** A credit note states nothing as paid: it is the amount credited. */
  creditNote?: boolean
}

export interface EInvoiceAmounts {
  lines: EInvoiceLine[]
  allowances: EInvoiceAllowance[]
  taxSubtotals: EInvoiceTaxSubtotal[]
  totals: EInvoiceTotals
}

/** UN/ECE Recommendation 20 codes for the units the inventory suggests. */
const UNIT_CODES: Record<string, string> = {
  l: 'LTR',
  ml: 'MLT',
  kg: 'KGM',
  g: 'GRM',
  m: 'MTR',
  cm: 'CMT',
  qt: 'QTL',
  gal: 'GLL',
  'fl oz': 'OZA',
  lb: 'LBR',
  oz: 'ONZ',
  ft: 'FOT',
  in: 'INH',
}

export function unitCodeFor(line: SourceLine): string {
  if (line.kind === 'labor' && line.quantity > 0) return 'HUR'
  if (line.kind !== 'part') return 'C62'
  return UNIT_CODES[(line.unit ?? '').trim().toLowerCase()] ?? 'H87'
}

/**
 * Rounds each value to the cent so that the rounded values add up to
 * `target` exactly: the leftover cents go to the values that lost the most
 * to rounding (largest remainder).
 */
export function distributeCents(values: number[], target: number): number[] {
  const cents = values.map((v) => v * 100)
  const floors = cents.map((c) => Math.floor(c + 1e-9))
  let missing = Math.round(target * 100) - floors.reduce((s, f) => s + f, 0)
  const order = cents
    .map((c, i) => ({ i, rest: c - floors[i] }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i)
  const result = [...floors]
  for (let k = 0; missing !== 0 && order.length > 0; k = (k + 1) % order.length) {
    const step = missing > 0 ? 1 : -1
    result[order[k].i] += step
    missing -= step
  }
  return result.map((c) => c / 100)
}

/** A price with up to six decimals, the fewest that keep quantity × price at the line amount. */
function priceFor(net: number, quantity: number): number {
  const abs = Math.abs(quantity)
  for (const decimals of [2, 4, 6]) {
    const factor = 10 ** decimals
    const price = Math.round((Math.abs(net) / abs) * factor) / factor
    if (Math.abs(price * abs - Math.abs(net)) < 0.005) return price
  }
  return Math.round((Math.abs(net) / abs) * 1e6) / 1e6
}

function lineQuantity(line: SourceLine): number {
  return line.quantity > 0 ? line.quantity : 1
}

export function computeAmounts(doc: SourceDocument, opts: AmountOptions): EInvoiceAmounts {
  if (doc.lines.length === 0) throw new EInvoiceProblem('noLines')
  if (parseTaxComponentDefinitions(doc.taxComponents)) throw new EInvoiceProblem('splitTax')
  const rate = doc.taxRate
  if (!opts.vatRegistered && rate > 0) throw new EInvoiceProblem('taxWithoutVatRegistration')
  const charged = opts.vatRegistered && rate > 0

  const categoryOf = (line: SourceLine): VatCategory => {
    if (!opts.vatRegistered) return 'O'
    if (charged && line.taxable) return 'S'
    if (!opts.untaxedCategory) throw new EInvoiceProblem('untaxedCategoryMissing')
    return opts.untaxedCategory
  }
  const categories = doc.lines.map(categoryOf)
  const untaxedCategory: VatCategory | null = categories.find((c) => c !== 'S') ?? null

  // The lines as printed, held to the cent and adding up to the printed subtotal.
  const subtotal = roundMoney(doc.subtotal)
  const printed = doc.lines.map((l) => roundMoney(l.total))
  const drift = roundMoney(subtotal - printed.reduce((s, v) => s + v, 0))
  if (Math.abs(drift) > 0.05) throw new EInvoiceProblem('totalsMismatch')
  if (drift !== 0) {
    const biggest = printed.reduce(
      (best, v, i) => (Math.abs(v) > Math.abs(printed[best]) ? i : best),
      0
    )
    printed[biggest] = roundMoney(printed[biggest] + drift)
  }

  const isS = (i: number) => categories[i] === 'S'
  const grossS = roundMoney(printed.reduce((s, v, i) => (isS(i) ? s + v : s), 0))
  const grossU = roundMoney(subtotal - grossS)
  const discount = roundMoney(doc.discountAmount)

  const calc = calculateTotals({
    subtotal,
    discountAmount: discount,
    taxRate: charged ? rate : 0,
    taxInclusive: doc.taxInclusive,
    taxableSubtotal: charged ? grossS : null,
  })
  if (Math.abs(calc.totalAmount - roundAsPrinted(doc.totalAmount)) > 0.005) {
    throw new EInvoiceProblem('totalsMismatch')
  }

  // The S lines' share of the discount, gross, and the S lines net of VAT.
  let nets = [...printed]
  let allowanceS = 0
  let grossDiscountS = 0
  if (charged) {
    if (doc.taxInclusive) {
      const taxedGross = roundMoney(calc.taxableAmount + calc.taxAmount)
      grossDiscountS = roundMoney(grossS - taxedGross)
      allowanceS = roundMoney(grossDiscountS / (1 + rate / 100))
      const indexes = printed.map((_, i) => i).filter(isS)
      const shares = distributeCents(
        indexes.map((i) => printed[i] / (1 + rate / 100)),
        roundMoney(calc.taxableAmount + allowanceS)
      )
      nets = [...printed]
      indexes.forEach((i, k) => {
        nets[i] = shares[k]
      })
    } else {
      grossDiscountS = roundMoney(grossS - calc.taxableAmount)
      allowanceS = grossDiscountS
    }
  }
  let allowanceU = roundMoney(discount - grossDiscountS)
  if (allowanceU < 0 || grossU === 0) {
    allowanceS = roundMoney(allowanceS + allowanceU)
    allowanceU = 0
  }

  const lines: EInvoiceLine[] = doc.lines.map((source, i) => {
    const net = nets[i]
    const quantity = net < 0 ? -lineQuantity(source) : lineQuantity(source)
    return {
      id: String(i + 1),
      name: source.name.trim() || '-',
      sellersItemId: source.partNumber?.trim() || null,
      quantity,
      unitCode: unitCodeFor(source),
      netAmount: net,
      price: priceFor(net, quantity),
      category: categories[i],
      percent: categories[i] === 'S' ? rate : categories[i] === 'O' ? null : 0,
    }
  })

  const percentOf = (c: VatCategory) => (c === 'S' ? rate : c === 'O' ? null : 0)
  const allowances: EInvoiceAllowance[] = []
  if (allowanceS > 0) {
    allowances.push({
      amount: allowanceS,
      reason: opts.texts.discount,
      category: 'S',
      percent: rate,
    })
  }
  if (allowanceU > 0 && untaxedCategory) {
    allowances.push({
      amount: allowanceU,
      reason: opts.texts.discount,
      category: untaxedCategory,
      percent: percentOf(untaxedCategory),
    })
  }

  const taxSubtotals: EInvoiceTaxSubtotal[] = []
  for (const category of ['S', 'E', 'Z', 'O'] as const) {
    if (!categories.includes(category)) continue
    const lineSum = roundMoney(
      lines.filter((l) => l.category === category).reduce((s, l) => s + l.netAmount, 0)
    )
    const off = allowances.filter((a) => a.category === category).reduce((s, a) => s + a.amount, 0)
    taxSubtotals.push({
      category,
      percent: percentOf(category),
      taxableAmount: roundMoney(lineSum - off),
      taxAmount: category === 'S' ? calc.taxAmount : 0,
      exemptionReason:
        category === 'E' ? opts.texts.exempt : category === 'O' ? opts.texts.notSubject : null,
    })
  }

  const lineExtension = roundMoney(lines.reduce((s, l) => s + l.netAmount, 0))
  const allowanceTotal = roundMoney(allowances.reduce((s, a) => s + a.amount, 0))
  const taxExclusive = roundMoney(lineExtension - allowanceTotal)
  const taxTotal = roundMoney(taxSubtotals.reduce((s, t) => s + t.taxAmount, 0))
  const taxInclusive = roundMoney(taxExclusive + taxTotal)
  if (Math.abs(taxInclusive - calc.totalAmount) > 0.005) {
    throw new EInvoiceProblem('totalsMismatch')
  }
  const prepaid = opts.creditNote
    ? 0
    : doc.manuallyPaid
      ? taxInclusive
      : Math.min(Math.max(0, roundMoney(doc.paid)), Math.max(0, taxInclusive))

  return {
    lines,
    allowances,
    taxSubtotals,
    totals: {
      lineExtension,
      allowanceTotal,
      taxExclusive,
      taxTotal,
      taxInclusive,
      prepaid,
      payable: roundMoney(taxInclusive - prepaid),
    },
  }
}
