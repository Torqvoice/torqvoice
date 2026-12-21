import { z } from 'zod'
import { roundMoney } from '@/lib/money'

/**
 * A supplier's invoice as the AI read it, turned into part lines the workshop
 * can check.
 *
 * The model only copies what is printed. Everything worked out from it, such
 * as the net cost of one part after a discount, is worked out here, and every
 * line is held against its own arithmetic: a quantity times a price that does
 * not come to the printed line total is a digit read wrong, and is said so on
 * the line rather than put on a job as if it were right.
 */

/** Pages read in one go: a parts invoice is one or two, a monthly one a few more. */
export const MAX_INVOICE_PAGES = 5
/** One page as the browser sends it, a JPEG of a sheet of paper. */
export const MAX_INVOICE_PAGE_BYTES = 3_000_000
/** The text of a PDF sent along with its pictures, over all pages. */
export const MAX_INVOICE_TEXT = 20_000
/** More lines than a parts invoice has, and few enough to check by eye. */
export const MAX_INVOICE_LINES = 100

/**
 * A figure in the model's answer. It is asked for plain numbers; one that
 * comes back as "1 234,50" or "12.50 EUR" anyway is still read.
 */
export function readAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  let text = value.replace(/[^\d.,-]/g, '')
  if (!/\d/.test(text)) return null
  const comma = text.lastIndexOf(',')
  const dot = text.lastIndexOf('.')
  if (comma > dot) {
    // The comma is last, so it is the decimal mark, unless it groups thousands.
    const thousands = dot === -1 && /^-?\d{1,3}(,\d{3}){2,}$/.test(text)
    text = thousands ? text.replaceAll(',', '') : text.replaceAll('.', '').replace(',', '.')
  } else {
    text = text.replaceAll(',', '')
  }
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

/** Anything, a key the model left out included: one gap must not lose the invoice. */
const anything = z.unknown().optional()
const amount = anything.transform(readAmount)
const flag = anything.transform((value) => value === true)
const text = (max: number) =>
  anything.transform((value) => {
    if (typeof value !== 'string' && typeof value !== 'number') return ''
    return String(value).replace(/\s+/g, ' ').trim().slice(0, max)
  })

const readLineSchema = z.object({
  partNumber: text(100),
  barcode: text(50),
  name: text(300),
  quantity: amount,
  unit: text(20),
  unitPrice: amount,
  discountPercent: amount,
  lineTotal: amount,
  taxPercent: amount,
  charge: flag,
})

const readInvoiceSchema = z.object({
  supplier: text(200),
  invoiceNumber: text(100),
  currency: text(10),
  creditNote: flag,
  pricesIncludeTax: flag,
  netTotal: amount,
  taxTotal: amount,
  total: amount,
  lines: z.array(readLineSchema).max(1000).catch([]),
})

export type ReadInvoice = z.infer<typeof readInvoiceSchema>
type ReadLine = z.infer<typeof readLineSchema>

/** A part already in stock that a line's number or barcode belongs to. */
export interface StockMatch {
  id: string
  name: string
  category: string | null
  unit: string | null
  /** False for a part whose stock is not counted: nothing can be received into it. */
  trackStock: boolean
}

export interface ScannedLine {
  partNumber: string
  barcode: string
  name: string
  quantity: number
  unit: string
  /** What one cost after discounts, before any tax. */
  netUnitCost: number
  /** Freight, a deposit or a fee: on the invoice, but not a part. */
  charge: boolean
  /** The figures on the line do not add up, or some could not be read. */
  needsCheck: boolean
  /** A return or a credit: nothing was bought, so it cannot be added. */
  returned: boolean
  stock: StockMatch | null
}

export interface ScannedInvoice {
  supplier: string
  invoiceNumber: string
  /** ISO 4217, or empty when the invoice does not say. */
  currency: string
  creditNote: boolean
  /** The net total printed on the invoice, when it has one. */
  netTotal: number | null
  /** False when the lines do not come to the printed net total. */
  totalsMatch: boolean
  /** The invoice goes on after the last of these lines. */
  incomplete: boolean
  lines: ScannedLine[]
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The model's answer, or null when it is not an invoice's worth of JSON. */
export function parseInvoiceAnswer(raw: string): (ReadInvoice & { cutOff: boolean }) | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  const text = raw.slice(start, end + 1)
  let answer = readJson(text)
  // A long invoice can run past the most a model writes in one answer. The
  // lines it finished are kept, and the review says that there are more.
  const cutOff = answer === undefined
  if (cutOff) answer = readJson(`${text}]}`)
  const parsed = readInvoiceSchema.safeParse(answer)
  return parsed.success ? { ...parsed.data, cutOff } : null
}

/** Whether two amounts are the same but for rounding on the invoice. */
const near = (a: number, b: number, slack: number) => Math.abs(a - b) <= slack + 1e-9

/** The tax in a line's price, and whether the line itself says so. */
interface LineTax {
  percent: number | null
  certain: boolean
}

function scanLine(line: ReadLine, taxOf: (line: ReadLine) => LineTax, gross: boolean) {
  const quantity = line.quantity ?? 1
  const returned = quantity < 0 || (line.lineTotal ?? 0) < 0 || (line.unitPrice ?? 0) < 0
  const count = Math.abs(quantity)
  const factor = 1 - Math.min(Math.max(line.discountPercent ?? 0, 0), 100) / 100

  let needsCheck = line.quantity === null || !line.name || count === 0
  let unitCost: number
  if (line.lineTotal !== null && count > 0) {
    // The line's total is what was paid, whatever the discount was called.
    unitCost = Math.abs(line.lineTotal) / count
    if (line.unitPrice !== null) {
      const slack = 0.02 + count * 0.005
      const paid = Math.abs(line.lineTotal)
      const listed = count * Math.abs(line.unitPrice)
      // Some invoices print the price before the discount and some after it.
      if (!near(listed * factor, paid, slack) && !near(listed, paid, slack)) needsCheck = true
    }
  } else {
    unitCost = Math.abs(line.unitPrice ?? 0) * factor
    // Nothing on the line to hold the price against.
    if (line.unitPrice === null) needsCheck = true
  }

  if (gross) {
    const { percent, certain } = taxOf(line)
    if (!certain) needsCheck = true
    if (percent !== null) unitCost /= 1 + percent / 100
  }

  return { quantity: count, netUnitCost: unitCost, needsCheck, returned }
}

/**
 * The checked lines of an invoice, ready for the review screen. `stockFor`
 * says which stocked part a line is, if any.
 */
export function scanInvoice(
  read: ReadInvoice & { cutOff?: boolean },
  stockFor: (line: { partNumber: string; barcode: string }) => StockMatch | null = () => null
): ScannedInvoice {
  const { total, taxTotal } = read
  const netTotal =
    read.netTotal ?? (total !== null && taxTotal !== null ? roundMoney(total - taxTotal) : null)
  // Prices with tax in them, and no rate on the line: the invoice's own.
  const invoiceRate =
    netTotal !== null && netTotal > 0 && taxTotal !== null ? (taxTotal / netTotal) * 100 : null
  const taxOf = (line: ReadLine): LineTax =>
    line.taxPercent !== null && line.taxPercent >= 0 && line.taxPercent <= 100
      ? { percent: line.taxPercent, certain: true }
      : // Over several lines it is an average, which is wrong for each of them
        // when they are taxed differently, and nothing on the invoice tells.
        { percent: invoiceRate, certain: invoiceRate !== null && read.lines.length === 1 }

  let sum = 0
  const printed = read.lines.filter(
    (line) => line.name || line.partNumber || line.lineTotal !== null
  )
  const lines = printed.slice(0, MAX_INVOICE_LINES).map((line): ScannedLine => {
    const figures = scanLine(line, taxOf, read.pricesIncludeTax)
    sum += figures.quantity * figures.netUnitCost * (figures.returned ? -1 : 1)
    return {
      partNumber: line.partNumber,
      barcode: line.barcode,
      name: line.name || line.partNumber,
      quantity: figures.quantity,
      unit: line.unit,
      netUnitCost: roundMoney(figures.netUnitCost),
      charge: line.charge,
      needsCheck: figures.needsCheck,
      returned: figures.returned,
      stock: line.charge ? null : stockFor(line),
    }
  })

  return {
    supplier: read.supplier,
    invoiceNumber: read.invoiceNumber,
    currency: /^[A-Z]{3}$/i.test(read.currency) ? read.currency.toUpperCase() : '',
    creditNote: read.creditNote,
    netTotal,
    totalsMatch:
      netTotal === null || near(Math.abs(sum), Math.abs(netTotal), 0.05 + read.lines.length * 0.01),
    incomplete: read.cutOff === true || printed.length > lines.length,
    lines,
  }
}

/** Fewer characters than this is a line number, not a part number. */
const MIN_PART_KEY = 4

/**
 * A part number as compared: suppliers print 06A 115 561 B, 06A-115-561-B and
 * 06a115561b for the same filter. Empty when too short to mean one part. The
 * lookup's SQL strips the same characters.
 */
export function partNumberKey(partNumber: string | null | undefined): string {
  const key = (partNumber ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return key.length >= MIN_PART_KEY ? key : ''
}

/**
 * How a received invoice is named in the stock history. The number leads, so
 * the same invoice is found again whatever the supplier was read as.
 */
export function receivedInvoiceNote(invoiceNumber: string, supplier: string): string {
  return [invoiceNumber.trim(), supplier.trim()].filter(Boolean).join(' · ')
}
