/**
 * "Who deleted that, and what was it?" The record is gone, so its id tells
 * nobody anything: a delete is logged with the name, and a payment with its
 * amount and invoice. Rows written before keep the id they were given.
 */
import { IntlMessageFormat } from 'intl-messageformat'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import audit from '../../../../messages/en/audit.json'

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  appSetting: { findMany: vi.fn() },
  customer: { findFirst: vi.fn(), deleteMany: vi.fn() },
  payment: { findFirst: vi.fn(), delete: vi.fn() },
  $transaction: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ db }))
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
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }))
vi.mock('@/features/custom-fields/Lib/deleteCustomFieldValues', () => ({
  deleteCustomFieldValuesOf: vi.fn(),
}))

import { auditSummaryParams } from '@/features/audit/Lib/summaryParams'
import { deleteCustomer } from '@/features/customers/Actions/customerActions'
import { deletePayment } from '@/features/payments/Actions/paymentActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { logAudit } from '@/lib/audit'
import { formatCurrency } from '@/lib/format'

type Details = { key: keyof typeof audit.summary; params: Record<string, string | number> }

/** An audit row's sentence as the log reads it in English. */
const sentence = ({ key, params }: Details) =>
  new IntlMessageFormat(audit.summary[key], 'en').format(
    auditSummaryParams(params, { connectorName: () => null, formatCurrency })
  )
const logged = () =>
  (vi.mocked(logAudit).mock.calls[0][1] as unknown as { details: Details }).details

beforeEach(() => {
  vi.clearAllMocks()
  db.user.findUnique.mockResolvedValue({ isSuperAdmin: false })
  db.appSetting.findMany.mockResolvedValue([{ key: SETTING_KEYS.CURRENCY_CODE, value: 'GBP' }])
  db.$transaction.mockImplementation(async (cb: (tx: typeof db) => unknown) => cb(db))
  db.customer.deleteMany.mockResolvedValue({ count: 1 })
})

describe('a delete in the audit log', () => {
  it('names the customer', async () => {
    db.customer.findFirst.mockResolvedValue({ name: 'Jane Sample' })
    expect((await deleteCustomer('cmyad0m0k')).success).toBe(true)
    expect(sentence(logged())).toBe('Deleted customer Jane Sample')
  })

  it('names a payment by its amount and invoice', async () => {
    db.payment.findFirst.mockResolvedValue({
      id: 'pay-1',
      amount: 100,
      serviceRecord: {
        id: 'job-1',
        vehicleId: 'v-1',
        invoiceNumber: 'INV-1001',
        title: 'Brakes',
        status: 'completed',
        sentAt: null,
        manuallyPaid: false,
        totalAmount: 500,
        cost: 0,
        editUnlockedAt: null,
        payments: [{ id: 'pay-1', amount: 100 }],
      },
    })
    expect((await deletePayment('pay-1')).success).toBe(true)
    expect(sentence(logged())).toBe('Deleted payment £100.00 for service INV-1001')
  })

  it('still reads, with the id, for a row written before', () => {
    expect(sentence({ key: 'customer_delete', params: { id: 'cmyad0m0k' } })).toBe(
      'Deleted customer cmyad0m0k'
    )
  })
})
