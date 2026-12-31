import 'server-only'
import { createHash } from 'node:crypto'

/** What a customer agrees to when they accept: the work, line by line, and what it costs. */
export const QUOTE_VERSION_SELECT = {
  title: true,
  description: true,
  subtotal: true,
  discountAmount: true,
  taxRate: true,
  taxAmount: true,
  totalAmount: true,
  partItems: {
    select: { name: true, quantity: true, unitPrice: true, total: true, excluded: true },
    orderBy: { sortOrder: 'asc' as const },
  },
  laborItems: {
    select: { description: true, hours: true, rate: true, total: true, excluded: true },
    orderBy: { sortOrder: 'asc' as const },
  },
} as const

interface VersionedQuote {
  title: string
  description: string | null
  subtotal: number
  discountAmount: number
  taxRate: number
  taxAmount: number
  totalAmount: number
  partItems: {
    name: string
    quantity: number
    unitPrice: number
    total: number
    excluded?: boolean | null
  }[]
  laborItems: {
    description: string
    hours: number
    rate: number
    total: number
    excluded?: boolean | null
  }[]
}

/**
 * A mark for the quote as it reads right now. The page the customer opens
 * carries it and the answer brings it back, so a quote the workshop changed
 * in between is not accepted at a price the customer never saw.
 *
 * Read from what is on the quote, not from `updatedAt`: opening the link or
 * a note for the workshop's own use touches the row without changing what
 * the customer agrees to. Fields are named one by one, so a caller may hand
 * over a row with more on it.
 */
export function quoteVersion(quote: VersionedQuote): string {
  const content = [
    quote.title,
    quote.description,
    quote.subtotal,
    quote.discountAmount,
    quote.taxRate,
    quote.taxAmount,
    quote.totalAmount,
    quote.partItems.map((p) => [p.name, p.quantity, p.unitPrice, p.total, !!p.excluded]),
    quote.laborItems.map((l) => [l.description, l.hours, l.rate, l.total, !!l.excluded]),
  ]
  return createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 32)
}
