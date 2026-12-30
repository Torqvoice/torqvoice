/** What the page about invoice numbers knows about where the numbering stands. */
export interface InvoiceNumbering {
  /** The last running number given out, or null when no job has one. */
  last: string | null
  /** The one that follows by itself. */
  next: string
  /** Today on the workshop's own calendar, for the format's `{year}` and `{month}`. */
  year: string
  month: string
}

/** A typed "Next invoice number", or null when it is not a whole number above zero. */
export function readRunningNumber(value: string): bigint | null {
  const digits = value.match(/^\s*(\d+)\s*$/)
  if (!digits) return null
  const number = BigInt(digits[1])
  return number > BigInt(0) ? number : null
}

export type NextNumberProblem = 'notWhole' | 'used'

/** Why a typed next number cannot be used, or null when it can or nothing is typed. */
export function nextNumberProblem(value: string, last: string | null): NextNumberProblem | null {
  if (value.trim() === '') return null
  const number = readRunningNumber(value)
  if (number === null) return 'notWhole'
  return last !== null && number <= BigInt(last) ? 'used' : null
}

/** The format with today's year and month written in. */
export function writtenPrefix(format: string, { year, month }: InvoiceNumbering): string {
  return format.replace(/\{year\}/g, year).replace(/\{month\}/g, month)
}
