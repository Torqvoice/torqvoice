/**
 * Whether a finished invoice or quote may still be edited.
 *
 * A workshop that has sent an invoice, or been paid for one, generally cannot
 * treat it as a draft any more: the customer holds a copy, the numbers are in
 * the books, and in many places an issued invoice is a document that must be
 * corrected by a credit note rather than quietly rewritten. Locking makes the
 * document match that reality instead of relying on everyone remembering.
 *
 * The lock is deliberately narrow. It freezes what the document *says it is
 * owed* — its line items, discount, tax, number and date — and nothing else.
 * Payments, status changes, sharing, attachments and internal notes all keep
 * working, because a locked invoice that could not be paid would be worse than
 * no lock at all. See `LOCKED_FIELDS` for the exact list.
 *
 * Everything here is pure: the state is derived from the document and the
 * org's settings, never stored. That means turning the setting off releases
 * every document at once with nothing to migrate, and no record can drift into
 * disagreeing with the rule that produced it. The single exception is a
 * deliberate unlock by an owner or admin, which is recorded on the row.
 */

import { balanceAfterPayments, roundMoney } from '@/lib/money'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'

/** When an invoice stops being editable. */
export type InvoiceLockTrigger = 'sent' | 'paid'

/** When a quote stops being editable. */
export type QuoteLockTrigger = 'sent' | 'accepted'

export const INVOICE_LOCK_TRIGGERS: InvoiceLockTrigger[] = ['sent', 'paid']
export const QUOTE_LOCK_TRIGGERS: QuoteLockTrigger[] = ['sent', 'accepted']

export interface DocumentLockSettings {
  invoiceLockEnabled: boolean
  invoiceLockTrigger: InvoiceLockTrigger
  quoteLockEnabled: boolean
  quoteLockTrigger: QuoteLockTrigger
}

/**
 * Why a document is locked, or `null` when it is editable. The reason is
 * carried rather than a bare boolean so the screen and the error message can
 * say which rule applied, instead of "you cannot edit this".
 */
export type LockReason = 'sent' | 'paid' | 'accepted' | 'einvoiced'

export interface LockState {
  locked: boolean
  reason: LockReason | null
  /** Set when an owner or admin has deliberately reopened the document. */
  unlockedAt: Date | null
}

const EDITABLE: LockState = { locked: false, reason: null, unlockedAt: null }

/**
 * Defaults are chosen so an upgrade changes nothing: locking is off until
 * someone turns it on. The triggers default to the later, less disruptive
 * point of the two, so switching it on for the first time locks as little as
 * possible.
 */
export const DOCUMENT_LOCK_DEFAULTS: DocumentLockSettings = {
  invoiceLockEnabled: false,
  invoiceLockTrigger: 'paid',
  quoteLockEnabled: false,
  quoteLockTrigger: 'accepted',
}

function readTrigger<T extends string>(value: string | undefined, allowed: T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

/**
 * Reads the stored settings, which are strings and may be absent or hand-
 * edited. An unrecognised trigger falls back to the default rather than
 * throwing: a bad settings row must not take out every invoice page.
 */
export function readDocumentLockSettings(
  settings: Record<string, string | undefined>,
  keys: {
    invoiceLockEnabled: string
    invoiceLockTrigger: string
    quoteLockEnabled: string
    quoteLockTrigger: string
  }
): DocumentLockSettings {
  return {
    invoiceLockEnabled: settings[keys.invoiceLockEnabled] === 'true',
    invoiceLockTrigger: readTrigger(
      settings[keys.invoiceLockTrigger],
      INVOICE_LOCK_TRIGGERS,
      DOCUMENT_LOCK_DEFAULTS.invoiceLockTrigger
    ),
    quoteLockEnabled: settings[keys.quoteLockEnabled] === 'true',
    quoteLockTrigger: readTrigger(
      settings[keys.quoteLockTrigger],
      QUOTE_LOCK_TRIGGERS,
      DOCUMENT_LOCK_DEFAULTS.quoteLockTrigger
    ),
  }
}

/** Where those settings are stored. */
export const LOCK_SETTING_KEYS = {
  invoiceLockEnabled: SETTING_KEYS.INVOICE_LOCK_ENABLED,
  invoiceLockTrigger: SETTING_KEYS.INVOICE_LOCK_TRIGGER,
  quoteLockEnabled: SETTING_KEYS.QUOTE_LOCK_ENABLED,
  quoteLockTrigger: SETTING_KEYS.QUOTE_LOCK_TRIGGER,
}

export type PaymentStatus = 'paid' | 'partial' | 'unpaid'

export interface LockableInvoice {
  /** Most recent time the invoice reached the customer, by email or link. */
  sentAt: Date | null
  /** Marked paid by hand, regardless of what has been recorded against it. */
  manuallyPaid: boolean
  totalAmount: number
  cost: number
  payments?: { amount: number }[]
  editUnlockedAt?: Date | null
}

export interface LockableQuote {
  status: string
  /** Most recent time the quote reached the customer, by email or link. */
  sentAt?: Date | null
  editUnlockedAt?: Date | null
}

/**
 * What an invoice is owed and what has been paid against it.
 *
 * `cost` is the fallback total for records predating itemised totals, matching
 * what the header and the PDF display. A zero-total invoice with nothing
 * recorded is unpaid, not paid: otherwise every empty draft would count as
 * settled and lock itself the moment the setting was turned on.
 */
export function invoicePaymentStatus(invoice: {
  manuallyPaid: boolean
  totalAmount: number
  cost: number
  payments?: { amount: number }[]
}): PaymentStatus {
  const total = invoice.totalAmount > 0 ? invoice.totalAmount : invoice.cost
  if (invoice.manuallyPaid) return 'paid'
  const paid = roundMoney((invoice.payments ?? []).reduce((sum, p) => sum + p.amount, 0))
  if (paid <= 0) return 'unpaid'
  // A payment against a zero-total document is a deposit on work not yet
  // priced, not a settled bill: without the total > 0 guard a prepayment on an
  // un-itemised draft would lock it before any lines exist. This also matches
  // how the billing list decides "paid", so the badge and the lock agree.
  return total > 0 && balanceAfterPayments(total, paid) <= 0 ? 'paid' : 'partial'
}

/**
 * An unlock is permission to correct *this* version of the document, so
 * issuing it again spends it: the customer now holds the corrected copy, and
 * that copy deserves the same protection the first one had. Without this an
 * invoice unlocked once would stay editable for good, which is the quiet way a
 * guardrail stops being one.
 *
 * Only sending supersedes an unlock, because only sending is a new issue of
 * the document. Under the "paid" trigger the invoice was already paid when it
 * was reopened, so nothing new happens to it and the unlock stands until
 * someone locks it again by hand.
 */
function unlockSupersededBy(unlockedAt: Date | null | undefined, event: Date | null): boolean {
  if (!unlockedAt || !event) return false
  return event.getTime() > unlockedAt.getTime()
}

export function invoiceLockState(
  invoice: LockableInvoice,
  settings: DocumentLockSettings
): LockState {
  if (!settings.invoiceLockEnabled) return EDITABLE

  if (settings.invoiceLockTrigger === 'sent') {
    if (!invoice.sentAt) return EDITABLE
    if (unlockSupersededBy(invoice.editUnlockedAt, invoice.sentAt)) {
      return { locked: true, reason: 'sent', unlockedAt: null }
    }
    return invoice.editUnlockedAt
      ? { locked: false, reason: null, unlockedAt: invoice.editUnlockedAt }
      : { locked: true, reason: 'sent', unlockedAt: null }
  }

  if (invoice.editUnlockedAt) {
    return { locked: false, reason: null, unlockedAt: invoice.editUnlockedAt }
  }

  // Partly paid still edits: the balance is often exactly what is being
  // discussed, and locking there would strand the document mid-negotiation.
  return invoicePaymentStatus(invoice) === 'paid'
    ? { locked: true, reason: 'paid', unlockedAt: null }
    : EDITABLE
}

/**
 * Quote statuses that mean the customer has agreed to these numbers. A
 * converted quote is the source of a job that is already running, so it counts
 * too.
 */
const AGREED_QUOTE_STATUSES = ['accepted', 'converted']

/** Statuses that mean the quote has left the workshop. */
const ISSUED_QUOTE_STATUSES = ['sent', ...AGREED_QUOTE_STATUSES]

/**
 * Whether a locked quote may move to `status`. Status changes stay open on a
 * locked quote, except one that would release the lock: that would be the
 * owner-or-admin unlock by another route. `reason` is the lock's own, which
 * names the trigger that set it.
 */
export function quoteStatusKeepsLock(reason: LockReason, status: string): boolean {
  return (reason === 'sent' ? ISSUED_QUOTE_STATUSES : AGREED_QUOTE_STATUSES).includes(status)
}

export function quoteLockState(quote: LockableQuote, settings: DocumentLockSettings): LockState {
  if (!settings.quoteLockEnabled) return EDITABLE

  const lockedByStatus =
    settings.quoteLockTrigger === 'sent'
      ? ISSUED_QUOTE_STATUSES.includes(quote.status)
      : AGREED_QUOTE_STATUSES.includes(quote.status)
  if (!lockedByStatus) return EDITABLE

  // An unlock is spent by sending the quote again, under either trigger:
  // unlike an invoice, a quote's status survives a re-send (an accepted quote
  // stays accepted), so without this the unlock would never expire and the
  // corrected copy the customer re-accepts would stay editable for good.
  if (quote.editUnlockedAt && !unlockSupersededBy(quote.editUnlockedAt, quote.sentAt ?? null)) {
    return { locked: false, reason: null, unlockedAt: quote.editUnlockedAt }
  }

  return {
    locked: true,
    reason: settings.quoteLockTrigger === 'sent' ? 'sent' : 'accepted',
    unlockedAt: null,
  }
}

/**
 * Raised when an edit is refused. Carries the reason so the caller can explain
 * which rule applied rather than reporting a bare failure.
 */
export class DocumentLockedError extends Error {
  constructor(readonly reason: LockReason) {
    super(
      reason === 'einvoiced'
        ? 'This invoice went to the buyer as an e-invoice and is in their books. Cancel it to send a credit note, then invoice the work again.'
        : `This document is locked because it has been ${reason}.`
    )
    this.name = 'DocumentLockedError'
  }
}

export function assertEditable(state: LockState): void {
  if (state.locked && state.reason) throw new DocumentLockedError(state.reason)
}
