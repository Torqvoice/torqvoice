/**
 * Completing an inspection locks its checks, and a certificate goes out on
 * them. A screen left open on another computer still shows them as open: what
 * it sends is refused and says why, instead of quietly changing what the
 * certificate says.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'desk@example.com' } })),
  getCachedMembership: vi.fn(async () => ({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', async () => {
  const messages = (await import('../../../../messages/en/inspections.json')).default
  return {
    getTranslations: async () => (key: keyof typeof messages.page) => messages.page[key],
  }
})
vi.mock('@/lib/notification-bus', () => ({ notificationBus: { emit: vi.fn() } }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn(async () => ({ isSuperAdmin: false })) },
    auditLog: { create: vi.fn(async () => ({})) },
    inspection: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    inspectionItem: { findFirst: vi.fn(), update: vi.fn(async () => ({ id: 'item-1' })) },
    $transaction: vi.fn(),
  },
}))

import { db } from '@/lib/db'
import {
  completeInspection,
  updateInspectionDetails,
  updateInspectionItem,
} from '@/features/inspections/Actions/inspectionActions'

const inspectionIs = (status: string) => {
  const inspection = { id: 'insp-1', status, vehicleId: 'veh-1', items: [], technician: null }
  vi.mocked(db.inspection.findFirst).mockResolvedValue(inspection as never)
  vi.mocked(db.inspectionItem.findFirst).mockResolvedValue({ id: 'item-1', inspection } as never)
}

beforeEach(() => vi.clearAllMocks())

describe('a completed inspection', () => {
  beforeEach(() => inspectionIs('completed'))

  const locked = {
    success: false,
    error: 'This inspection is completed. Reopen it to change it.',
  }

  it('refuses a grade and a note from a screen that still shows it open', async () => {
    const answer = await updateInspectionItem('item-1', { condition: 'fail', notes: 'Worn' })
    expect(answer).toMatchObject(locked)
    expect(db.inspectionItem.update).not.toHaveBeenCalled()
  })

  it('refuses a change to what the certificate says', async () => {
    const answer = await updateInspectionDetails('insp-1', { certificateNumber: 'X-1' })
    expect(answer).toMatchObject(locked)
    expect(db.inspection.update).not.toHaveBeenCalled()
  })

  it('keeps the day it was completed when Complete is pressed a second time', async () => {
    expect(await completeInspection('insp-1')).toMatchObject({ success: true })
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(db.inspection.updateMany).not.toHaveBeenCalled()
  })
})

describe('an open inspection', () => {
  it('still takes both', async () => {
    inspectionIs('in_progress')
    expect(await updateInspectionItem('item-1', { condition: 'pass' })).toMatchObject({
      success: true,
    })
    expect(await updateInspectionDetails('insp-1', { mileage: 1000 })).toMatchObject({
      success: true,
    })
  })
})
