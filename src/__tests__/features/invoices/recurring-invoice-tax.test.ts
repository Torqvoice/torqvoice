/**
 * What tax a new recurring template is stored with, whatever the form sent.
 */
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: async () => ({ user: { id: 'user-1' } }),
  getCachedMembership: async () => ({ organizationId: 'org-1', role: 'owner' }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'UTC' }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: async () => ({ isSuperAdmin: false }) },
    vehicle: { findFirst: vi.fn() },
    appSetting: { findMany: vi.fn() },
    recurringInvoice: { create: vi.fn() },
  },
}))

import { createRecurringInvoice } from '@/features/billing/Actions/recurringInvoiceActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { db } from '@/lib/db'

const INPUT = {
  title: 'Storage',
  frequency: 'monthly',
  nextRunDate: '2026-10-01',
  cost: 100,
  taxRate: 25,
} as never

const stored = () => vi.mocked(db.recurringInvoice.create).mock.calls[0][0].data

beforeEach(() => {
  vi.mocked(db.recurringInvoice.create).mockReset()
  vi.mocked(db.recurringInvoice.create).mockResolvedValue({ id: 'ri-1' } as never)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([
    { key: SETTING_KEYS.TAX_ENABLED, value: 'true' },
    { key: SETTING_KEYS.DEFAULT_TAX_RATE, value: '25' },
    { key: SETTING_KEYS.TAX_INCLUSIVE, value: 'true' },
  ] as never)
})

it('charges a tax exempt customer no tax', async () => {
  vi.mocked(db.vehicle.findFirst).mockResolvedValue({
    id: 'veh-1',
    customer: { taxExempt: true },
  } as never)

  const result = await createRecurringInvoice({ ...(INPUT as object), vehicleId: 'veh-1' } as never)

  expect(result.success).toBe(true)
  expect(stored()).toMatchObject({ taxRate: 0 })
})

it('takes prices as including tax where the workshop types them that way', async () => {
  vi.mocked(db.vehicle.findFirst).mockResolvedValue({ id: 'veh-1', customer: null } as never)

  await createRecurringInvoice({ ...(INPUT as object), vehicleId: 'veh-1' } as never)

  expect(stored()).toMatchObject({ taxRate: 25, taxInclusive: true })
})
