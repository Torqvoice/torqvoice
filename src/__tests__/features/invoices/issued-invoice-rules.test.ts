/**
 * When an invoice prints from the copy that was kept, and when that copy is
 * taken. One rule: it follows the job until it is paid or locked. Sharing,
 * emailing and part payments do not stop it. Pinned down case by case.
 */
import { describe, expect, it } from 'vitest'
import {
  isFinalCopy,
  readIssuedInvoiceData,
  rendersFromIssue,
  shouldIssue,
  wasIssuedBeforeTracking,
} from '@/features/invoices/Lib/issuedInvoice'
import { DOCUMENT_LOCK_DEFAULTS } from '@/lib/document-lock'

const t0 = new Date('2026-09-01T10:00:00Z')
const t1 = new Date('2026-09-02T10:00:00Z')
const t2 = new Date('2026-09-03T10:00:00Z')

const OFF = DOCUMENT_LOCK_DEFAULTS
const LOCK_SENT = { ...OFF, invoiceLockEnabled: true, invoiceLockTrigger: 'sent' as const }
const LOCK_PAID = { ...OFF, invoiceLockEnabled: true, invoiceLockTrigger: 'paid' as const }

/** An invoice of 100 that was shared at t0 and is not paid. */
const shared = (over: Record<string, unknown> = {}) => ({
  status: 'in-progress',
  issuedAt: t0 as Date | null,
  issuedData: { version: 1 } as unknown,
  editUnlockedAt: null as Date | null,
  sentAt: t0 as Date | null,
  manuallyPaid: false,
  totalAmount: 100,
  cost: 100,
  payments: [] as { amount: number; createdAt?: Date }[],
  ...over,
})
const paid = (over: Record<string, unknown> = {}) =>
  shared({ payments: [{ amount: 100, createdAt: t1 }], ...over })

describe('rendersFromIssue', () => {
  it('follows the job while it is a draft, shared, or paid in part', () => {
    expect(rendersFromIssue(shared({ issuedAt: null, issuedData: null }), OFF)).toBe(false)
    expect(rendersFromIssue(shared(), OFF)).toBe(false)
    expect(rendersFromIssue(shared({ payments: [{ amount: 40 }] }), OFF)).toBe(false)
  })

  it('follows a shared job under the lock-when-paid setting too', () => {
    expect(rendersFromIssue(shared(), LOCK_PAID)).toBe(false)
  })

  it('stays as it was once paid, locked, cancelled or sent as an e-invoice', () => {
    expect(rendersFromIssue(paid(), OFF)).toBe(true)
    expect(rendersFromIssue(shared({ manuallyPaid: true }), OFF)).toBe(true)
    expect(rendersFromIssue(shared(), LOCK_SENT)).toBe(true)
    expect(rendersFromIssue(shared({ status: 'cancelled' }), OFF)).toBe(true)
    expect(rendersFromIssue(shared({ eInvoices: [{ id: 'e1' }] }), OFF)).toBe(true)
  })

  it('follows the job when there is no copy, or only one from before it was finished', () => {
    expect(rendersFromIssue(paid({ issuedData: null }), OFF)).toBe(false)
    expect(rendersFromIssue(paid({ issuedData: { version: 1, final: false } }), OFF)).toBe(false)
  })

  it('follows the job again while reopened, until a newer copy is taken', () => {
    expect(rendersFromIssue(paid({ editUnlockedAt: t2 }), LOCK_PAID)).toBe(false)
    const again = { version: 1, final: true, capturedAt: t2.toISOString() }
    expect(rendersFromIssue(paid({ editUnlockedAt: t1, issuedData: again }), LOCK_PAID)).toBe(true)
  })
})

describe('shouldIssue', () => {
  it('captures a never-issued invoice for any reason', () => {
    for (const reason of ['sent', 'paid', 'closing', 'backfill'] as const) {
      expect(shouldIssue(shared({ issuedAt: null }), reason, OFF)).toBe(true)
    }
  })

  it('takes the copy again when a shared invoice is paid in full, however it is paid', () => {
    expect(shouldIssue(paid(), 'paid', OFF)).toBe(true)
    expect(
      shouldIssue(
        paid({
          payments: [
            { amount: 60, createdAt: t2 },
            { amount: 40, createdAt: t1 },
          ],
        }),
        'paid',
        OFF
      )
    ).toBe(true)
    expect(shouldIssue(shared({ manuallyPaid: true, manuallyPaidAt: t1 }), 'paid', OFF)).toBe(true)
  })

  it('takes none for a part payment, nor when a paid invoice is paid again', () => {
    expect(shouldIssue(shared({ payments: [{ amount: 40, createdAt: t1 }] }), 'paid', OFF)).toBe(
      false
    )
    expect(
      shouldIssue(
        shared({
          manuallyPaid: true,
          manuallyPaidAt: t1,
          payments: [{ amount: 100, createdAt: t2 }],
        }),
        'paid',
        OFF
      )
    ).toBe(false)
  })

  it('leaves a paid or locked invoice alone when it is sent again', () => {
    expect(shouldIssue(paid(), 'sent', OFF)).toBe(false)
    expect(shouldIssue(shared(), 'sent', LOCK_SENT)).toBe(false)
  })

  it('takes it again when a reopened invoice is sent or locked, never when it is paid', () => {
    const reopened = paid({ editUnlockedAt: t2 })
    expect(shouldIssue(reopened, 'sent', LOCK_PAID)).toBe(true)
    expect(shouldIssue(reopened, 'closing', LOCK_PAID)).toBe(true)
    expect(shouldIssue(reopened, 'paid', LOCK_PAID)).toBe(false)
    expect(shouldIssue(reopened, 'backfill', LOCK_PAID)).toBe(false)
  })
})

describe('isFinalCopy', () => {
  it('is the copy that stays only once the invoice is finished', () => {
    expect(isFinalCopy(shared(), 'sent', OFF, t1)).toBe(false)
    expect(isFinalCopy(shared({ payments: [{ amount: 40 }] }), 'paid', OFF, t1)).toBe(false)
    expect(isFinalCopy(paid(), 'paid', OFF, t1)).toBe(true)
    // Sending is what locks it, so the copy taken for that send stays.
    expect(isFinalCopy(shared({ sentAt: null }), 'sent', LOCK_SENT, t1)).toBe(true)
    expect(isFinalCopy(shared(), 'closing', OFF, t1)).toBe(true)
  })
})

describe('wasIssuedBeforeTracking', () => {
  it('is true for an invoice that went out before issuing existed', () => {
    expect(
      wasIssuedBeforeTracking({ issuedAt: null, sentAt: t0, manuallyPaid: false, payments: [] })
    ).toBe(true)
    expect(
      wasIssuedBeforeTracking({ issuedAt: null, sentAt: null, manuallyPaid: true, payments: [] })
    ).toBe(true)
    expect(
      wasIssuedBeforeTracking({
        issuedAt: null,
        sentAt: null,
        manuallyPaid: false,
        payments: [{ amount: 10 }],
      })
    ).toBe(true)
  })

  it('is false for a draft and for anything already issued', () => {
    expect(
      wasIssuedBeforeTracking({ issuedAt: null, sentAt: null, manuallyPaid: false, payments: [] })
    ).toBe(false)
    expect(
      wasIssuedBeforeTracking({ issuedAt: t0, sentAt: t0, manuallyPaid: true, payments: [] })
    ).toBe(false)
  })
})

describe('readIssuedInvoiceData', () => {
  it('reads a snapshot with fields this version never heard of', () => {
    const data = readIssuedInvoiceData({
      version: 7,
      workshop: { name: 'Shop', address: 'Road 1', phone: '', email: '', futureField: 'x' },
      invoiceSettings: { paymentTerms: 'Net 14', somethingNew: true },
      customer: { name: 'Ann', loyaltyTier: 'gold' },
    })
    expect(data?.workshop.name).toBe('Shop')
    expect(data?.invoiceSettings.paymentTerms).toBe('Net 14')
    expect(data?.customer?.name).toBe('Ann')
  })

  it('fills the blocks every renderer reads when a snapshot lacks them', () => {
    const data = readIssuedInvoiceData({ version: 1 })
    expect(data?.workshop).toEqual({ name: '', address: '', phone: '', email: '' })
    expect(data?.invoiceSettings).toEqual({})
  })

  it('refuses what is not a snapshot at all', () => {
    expect(readIssuedInvoiceData(null)).toBeNull()
    expect(readIssuedInvoiceData('nope')).toBeNull()
    expect(readIssuedInvoiceData({ workshop: {} })).toBeNull()
  })
})
