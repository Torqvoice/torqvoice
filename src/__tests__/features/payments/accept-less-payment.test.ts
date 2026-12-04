/**
 * "Accept less" settles an invoice for what the customer paid in the end.
 * The invoice's total becomes that amount through a discount, so its tax
 * follows, what is still unpaid of it is recorded as a payment, and the
 * invoice then reads paid in full. Amounts it cannot settle for are refused
 * in the workshop's currency, and a locked invoice is refused as any other
 * change to what it says is owed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import service from '../../../../messages/en/service.json'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }))
vi.mock('@/features/invoices/Lib/issueInvoice', () => ({
  issueInvoice: vi.fn().mockResolvedValue(false),
}))
vi.mock('@/lib/workshop-timezone', () => ({
  workshopTimeZone: vi.fn().mockResolvedValue('Pacific/Auckland'),
}))
vi.mock('@/lib/document-lock.server', () => ({ assertInvoiceEditable: vi.fn() }))
vi.mock('@/features/vehicles/Lib/lineSums', () => ({ serviceRecordLineSums: vi.fn() }))
vi.mock('@/features/integrations/Lib/events', () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => {
    let messages: unknown = { service }
    for (const part of namespace.split('.')) messages = (messages as Record<string, unknown>)[part]
    return (key: string, values?: Record<string, string>) =>
      Object.entries(values ?? {}).reduce(
        (text, [name, value]) => text.replace(`{${name}}`, value),
        (messages as Record<string, string>)[key]
      )
  },
}))

const tx = {
  $queryRaw: vi.fn(),
  payment: { aggregate: vi.fn(), create: vi.fn() },
  serviceRecord: { update: vi.fn() },
}
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    appSetting: { findMany: vi.fn() },
    serviceRecord: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { assertInvoiceEditable } from '@/lib/document-lock.server'
import { serviceRecordLineSums } from '@/features/vehicles/Lib/lineSums'
import { DocumentLockedError } from '@/lib/document-lock'
import { acceptLessPayment } from '@/features/payments/Actions/acceptLessPayment'
import { acceptLessTotals } from '@/features/payments/Lib/acceptLess'
import { notifyIntegrations } from '@/features/integrations/Lib/events'

const ORG = 'org-1'

/** An invoice of 1800 at 25% tax; `paid` is what has already come in. */
function invoice({ inclusive = false, paid = 0 }: { inclusive?: boolean; paid?: number } = {}) {
  vi.mocked(db.serviceRecord.findFirst).mockResolvedValue({
    id: 'job-1',
    vehicleId: 'v-1',
    status: 'completed',
    invoiceNumber: 'INV-1001',
    title: 'Service',
  } as any)
  tx.$queryRaw.mockResolvedValue([
    {
      status: 'completed',
      totalAmount: 1800,
      taxRate: 25,
      taxInclusive: inclusive,
      taxComponents: null,
      discountAmount: 0,
    },
  ])
  tx.payment.aggregate.mockResolvedValue({ _sum: { amount: paid } })
  vi.mocked(serviceRecordLineSums).mockResolvedValue(
    inclusive
      ? { subtotal: 1800, taxableSubtotal: 1800 }
      : { subtotal: 1440, taxableSubtotal: 1440 }
  )
}

const accept = (amount: number) =>
  acceptLessPayment({ serviceRecordId: 'job-1', amount, date: '2026-12-04', method: 'transfer' })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getCachedSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: ORG,
    role: 'owner',
    roleId: null,
    customRole: null,
  } as any)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as any)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([
    { key: SETTING_KEYS.CURRENCY_CODE, value: 'GBP' },
  ] as any)
  vi.mocked(db.$transaction).mockImplementation(async (cb: any) => cb(tx))
  tx.payment.create.mockImplementation(async ({ data }: any) => ({ id: 'pay-1', ...data }))
  vi.mocked(assertInvoiceEditable).mockResolvedValue(undefined)
})

describe('accepting less than the invoice says', () => {
  it('brings a tax-exclusive invoice to the amount, retaxed, and records the payment', async () => {
    invoice()
    const result = await accept(1700)

    expect(result.success).toBe(true)
    expect(tx.serviceRecord.update).toHaveBeenCalledWith({
      where: { id: 'job-1' },
      data: expect.objectContaining({
        discountType: 'fixed',
        discountValue: 80,
        discountAmount: 80,
        taxAmount: 340,
        totalAmount: 1700,
      }),
    })
    expect(tx.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ serviceRecordId: 'job-1', amount: 1700, method: 'transfer' }),
    })
    expect(result.data).toMatchObject({ totalAmount: 1700, writtenOff: 100, amount: 1700 })
  })

  it('brings a tax-inclusive invoice to the amount, retaxed', async () => {
    invoice({ inclusive: true })
    const result = await accept(1700)

    expect(result.success).toBe(true)
    expect(tx.serviceRecord.update).toHaveBeenCalledWith({
      where: { id: 'job-1' },
      data: expect.objectContaining({ discountAmount: 100, taxAmount: 340, totalAmount: 1700 }),
    })
  })

  it('records only what is still unpaid of the amount accepted', async () => {
    invoice({ paid: 500 })
    const result = await accept(1700)

    expect(result.success).toBe(true)
    expect(tx.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ amount: 1200 }),
    })
  })

  it('records no payment when what came in already covers the amount accepted', async () => {
    invoice({ paid: 1700 })
    const result = await accept(1700)

    expect(result.success).toBe(true)
    expect(tx.payment.create).not.toHaveBeenCalled()
    expect(tx.serviceRecord.update).toHaveBeenCalled()
  })

  it('refuses the full total or more, and says what the total is', async () => {
    invoice()
    const result = await accept(1800)

    expect(result.success).toBe(false)
    expect(result.error).toBe(
      'The invoice total is £1,800.00. Accept less needs an amount below that.'
    )
    expect(tx.serviceRecord.update).not.toHaveBeenCalled()
  })

  it('refuses less than has already been paid', async () => {
    invoice({ paid: 1000 })
    const result = await accept(900)

    expect(result.error).toBe(
      '£1,000.00 has already been paid. The amount accepted cannot be less than that.'
    )
    expect(tx.serviceRecord.update).not.toHaveBeenCalled()
    expect(tx.payment.create).not.toHaveBeenCalled()
  })

  it('refuses a locked invoice before changing anything', async () => {
    invoice()
    vi.mocked(assertInvoiceEditable).mockRejectedValue(new DocumentLockedError('sent'))
    const result = await accept(1700)

    expect(result.success).toBe(false)
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('tells the accounting connectors about the changed invoice and the payment', async () => {
    invoice()
    await accept(1700)

    expect(notifyIntegrations).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'service.update', entityId: 'job-1' })
    )
    expect(notifyIntegrations).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'payment.create', entity: 'Payment', entityId: 'pay-1' })
    )
  })

  it('refuses an amount tax rounding cannot reach, and names the nearest that can', async () => {
    invoice()
    // 1440 net at 25%: find a cent between 1600 and 1700 no discount lands on.
    const args = {
      subtotal: 1440,
      taxableSubtotal: null,
      taxRate: 25,
      taxInclusive: false,
      taxComponents: null,
    }
    let skipped = 0
    for (let cents = 160000; cents < 170000 && !skipped; cents++) {
      const found = acceptLessTotals({ ...args, accepted: cents / 100 })
      if (found && 'unreachable' in found) skipped = cents / 100
    }
    expect(skipped).toBeGreaterThan(0)

    const result = await accept(skipped)
    expect(result.success).toBe(false)
    expect(result.error).toMatch(
      /^Tax rounding means the total cannot come to exactly £1,6\d\d\.\d\d\./
    )
    expect(tx.serviceRecord.update).not.toHaveBeenCalled()
    expect(tx.payment.create).not.toHaveBeenCalled()
  })

  it('asks again whether the invoice may change once the row is held', async () => {
    invoice()
    vi.mocked(assertInvoiceEditable)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new DocumentLockedError('sent'))
    const result = await accept(1700)

    expect(result.success).toBe(false)
    expect(tx.serviceRecord.update).not.toHaveBeenCalled()
    expect(tx.payment.create).not.toHaveBeenCalled()
  })

  it('refuses an invoice cancelled while it waited for the row', async () => {
    invoice()
    tx.$queryRaw.mockResolvedValue([
      {
        status: 'cancelled',
        totalAmount: 1800,
        taxRate: 25,
        taxInclusive: false,
        taxComponents: null,
        discountAmount: 0,
      },
    ])
    const result = await accept(1700)

    expect(result.success).toBe(false)
    expect(tx.serviceRecord.update).not.toHaveBeenCalled()
  })

  it('refuses a job of another workshop', async () => {
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    const result = await accept(1700)

    expect(result.error).toBe('Service record not found')
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(vi.mocked(db.serviceRecord.findFirst).mock.calls[0][0]).toMatchObject({
      where: { id: 'job-1', organizationId: ORG },
    })
  })
})
