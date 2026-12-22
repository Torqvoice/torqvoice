/**
 * Switching a paused recurring invoice on again bills from today: the periods
 * that passed while it was paused are left out, one due today still is billed,
 * and the billing day stays the one the workshop chose, on its own clock.
 *
 * It only flipped the switch before, with the next run left in the past, and
 * the hourly run then sent one invoice an hour for every month it was paused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Pacific/Auckland' }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    appSetting: { findMany: vi.fn() },
    recurringInvoice: { findFirst: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import {
  processRecurringInvoices,
  toggleRecurringInvoice,
} from '@/features/billing/Actions/recurringInvoiceActions'

/** Midnight in Auckland, NZDT (UTC+13) or NZST (UTC+12). */
const nzdt = (day: string) => new Date(`${day}T00:00:00+13:00`)
const nzst = (day: string) => new Date(`${day}T00:00:00+12:00`)

async function toggle(template: Record<string, unknown>) {
  vi.mocked(db.recurringInvoice.findFirst).mockResolvedValue({
    id: 'ri-1',
    isActive: false,
    frequency: 'monthly',
    ...template,
  } as never)
  const result = await toggleRecurringInvoice('ri-1')
  expect(result.success).toBe(true)
  return vi.mocked(db.recurringInvoice.updateMany).mock.calls[0][0].data
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  // Wednesday 11 November 2026, 09:00 in Auckland; still the 10th in UTC.
  vi.setSystemTime(new Date('2026-11-10T20:00:00Z'))
  vi.mocked(getCachedSession).mockResolvedValue({ user: { id: 'user-1' } } as never)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: 'org-1',
    role: 'owner',
  } as never)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('switching a paused recurring invoice on again', () => {
  it('leaves out the months it was paused', async () => {
    expect(await toggle({ nextRunDate: nzst('2026-06-15') })).toEqual({
      isActive: true,
      nextRunDate: nzdt('2026-11-15'),
    })
  })

  it('still bills a period due today in the workshop', async () => {
    expect(await toggle({ nextRunDate: nzst('2026-08-11') })).toEqual({
      isActive: true,
      nextRunDate: nzdt('2026-11-11'),
    })
  })

  it('goes on to the next period when this one was yesterday in the workshop', async () => {
    expect(await toggle({ nextRunDate: nzst('2026-08-10') })).toEqual({
      isActive: true,
      nextRunDate: nzdt('2026-12-10'),
    })
  })

  it('keeps the last day of the month past a shorter one', async () => {
    vi.setSystemTime(new Date('2027-03-02T00:00:00Z'))
    expect(await toggle({ nextRunDate: nzdt('2026-12-31') })).toEqual({
      isActive: true,
      nextRunDate: nzdt('2027-03-31'),
    })
  })

  it('leaves a run still to come where it is', async () => {
    expect(await toggle({ nextRunDate: nzdt('2026-12-01'), frequency: 'yearly' })).toEqual({
      isActive: true,
      nextRunDate: nzdt('2026-12-01'),
    })
  })

  it('changes nothing but the switch when it is paused', async () => {
    expect(await toggle({ nextRunDate: nzst('2026-06-15'), isActive: true })).toEqual({
      isActive: false,
    })
  })
})

describe('a recurring invoice switched on after its end date', () => {
  it('is switched off again rather than billed', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 })
    const create = vi.fn()
    vi.mocked(db.$transaction).mockImplementation((async (run: (tx: unknown) => unknown) =>
      run({ recurringInvoice: { updateMany }, serviceRecord: { create } })) as never)
    vi.mocked(db.recurringInvoice.findMany).mockResolvedValue([
      {
        id: 'ri-1',
        frequency: 'monthly',
        nextRunDate: nzdt('2026-11-01'),
        endDate: new Date(nzdt('2026-10-31').getTime() - 1),
        cost: 500,
        taxRate: 0,
        templateParts: [],
        templateLabor: [],
      },
    ] as never)

    expect(await processRecurringInvoices()).toMatchObject({
      success: true,
      data: { processed: 0 },
    })
    expect(create).not.toHaveBeenCalled()
    expect(updateMany).toHaveBeenCalledTimes(1)
    expect(updateMany.mock.calls[0][0].data).toEqual({ isActive: false })
  })
})
