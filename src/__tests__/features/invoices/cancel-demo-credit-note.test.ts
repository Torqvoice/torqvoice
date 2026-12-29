/**
 * The public demo runs with real provider credentials, so nothing in it may
 * send to a paid service (src/lib/demo.ts). Cancelling there makes no credit
 * note: no e-invoice can have gone out from the demo to credit.
 */
import { expect, it, vi } from 'vitest'

vi.mock('@/lib/demo', () => ({ isDemoMode: true, demoGuard: vi.fn() }))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({ user: { id: 'user-1' } })),
  getCachedMembership: vi.fn(async () => ({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/notification-bus', () => ({ notificationBus: { emit: vi.fn() } }))
vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(),
  auditDetails: (key: string, params?: unknown) => ({ key, params }),
}))
vi.mock('@/features/time-tracking/Lib/timeEntries', () => ({
  stopJobClocks: vi.fn(async () => []),
}))
vi.mock('@/features/invoices/Lib/issueInvoice', () => ({ issueInvoice: vi.fn(async () => false) }))
const prepareCreditNote = vi.fn()
const deliverCreditNote = vi.fn()
vi.mock('@/features/einvoice/Lib/einvoice.server', () => ({
  prepareCreditNote: (...args: unknown[]) => prepareCreditNote(...args),
  deliverCreditNote: (...args: unknown[]) => deliverCreditNote(...args),
}))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn(async () => ({ isSuperAdmin: false })) },
    serviceRecord: {
      findFirst: vi.fn(async () => ({
        id: 'job-1',
        title: 'Brakes',
        status: 'completed',
        vehicleId: null,
        invoiceNumber: '2026-1002',
        issuedAt: new Date('2026-10-01T10:00:00Z'),
        sentAt: new Date('2026-10-01T10:00:00Z'),
        manuallyPaid: false,
        totalAmount: 1000,
        cost: 0,
        payments: [],
        vehicle: null,
      })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => {
      const { db } = await import('@/lib/db')
      return cb(db)
    }),
  },
}))

const { cancelServiceRecord } = await import('@/features/vehicles/Actions/cancelServiceRecord')

it('cancels without sending a credit note anywhere', async () => {
  const result = await cancelServiceRecord({ recordId: 'job-1' })
  expect(result).toMatchObject({ success: true, data: { creditNote: null } })
  expect(prepareCreditNote).not.toHaveBeenCalled()
  expect(deliverCreditNote).not.toHaveBeenCalled()
})
