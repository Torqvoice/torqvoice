/**
 * Where an e-invoice stands, and which of those states mean the buyer has,
 * or may have, the invoice in their books.
 *
 * - queued: claimed for sending; the call to the access point is under way.
 * - sending: the access point accepted it for delivery.
 * - delivered: the access point confirmed delivery.
 * - failed: refused before anything went out (the access point said no, or
 *   it was never reached); safe to build and send again.
 * - uncertain: the call broke after it may have reached the access point, or
 *   a send was interrupted. It may be in the buyer's books, and the access
 *   point does not drop a second copy (Billit sandbox, 2 Dec 2026), so it is
 *   only ever sent again on purpose, as stored.
 */
export type EInvoiceStatus = 'queued' | 'sending' | 'delivered' | 'failed' | 'uncertain'

/** The states in which the invoice counts as gone: locked, not sent again, credited on cancel. */
export const OUT_STATUSES: EInvoiceStatus[] = ['queued', 'sending', 'delivered', 'uncertain']

/** A queued send this old was interrupted (a restart mid-send) and is treated as uncertain. */
export const QUEUED_STALE_MS = 5 * 60_000

/** Prisma filter: jobs whose invoice has not gone out as an e-invoice. */
export const NOT_EINVOICED = {
  eInvoices: { none: { kind: 'invoice', status: { in: OUT_STATUSES } } },
}

/**
 * A reason Torqvoice states itself, stored as a code and worded on screen in
 * the viewer's language. Anything else in statusDetail is the access point's
 * own words, shown as they came.
 */
export type ReasonCode =
  | 'unreachable'
  | 'interrupted'
  | 'noAccessPoint'
  | 'connection'
  | 'numbering'
  | 'unexpected'
  | 'accessPointKey'
  | 'accessPointAuth'
  /** A cancel refused while the invoice's own send is still under way. */
  | 'einvoiceSending'

export const reasonCode = (code: ReasonCode) => `code:${code}`

export function readReasonCode(detail: string | null | undefined): ReasonCode | null {
  return detail?.startsWith('code:') ? (detail.slice(5) as ReasonCode) : null
}
