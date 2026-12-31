/**
 * Completing an inspection puts the next test date on the vehicle, which is
 * where the inspection reminders look. They used to stay empty however many
 * inspections had a next test date.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => {
  const db = {
    inspection: { findFirst: vi.fn(), updateMany: vi.fn() },
    inspectionItem: { findMany: vi.fn(async () => []) },
    vehicleInspectionStatus: { updateMany: vi.fn(), createMany: vi.fn() },
    appSetting: { findMany: vi.fn(async () => []) },
    user: { findUnique: vi.fn(async () => null) },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  }
  db.$transaction.mockImplementation(async (run: (tx: typeof db) => unknown) => run(db))
  return { db }
})
vi.mock('@/lib/notification-bus', () => ({ notificationBus: { emit: vi.fn() } }))
vi.mock('@/features/condition-map/Lib/loadMarks.server', () => ({
  loadMarkTypeRows: vi.fn(async () => []),
}))
vi.mock('@/features/invoice-designer/Lib/designSnapshots', () => ({
  ensureDesignSnapshot: vi.fn(async () => 'design'),
  ensureAssetSnapshot: vi.fn(),
}))
vi.mock('@/features/signatures/Lib/memberSignature.server', () => ({
  inspectorUserId: vi.fn(),
  memberSignatureDataUri: vi.fn(async () => null),
}))

import { finishInspection } from '@/features/inspections/Lib/completeInspection.server'
import { db } from '@/lib/db'

const due = new Date('2028-05-03T22:00:00Z')
const statuses = vi.mocked(db.vehicleInspectionStatus)
const findInspection = vi.mocked(db.inspection.findFirst)

/** The inspection being completed, then whether the vehicle has a newer one. */
function inspectionWith(nextTestDue: Date | null, newer: { id: string } | null = null) {
  findInspection
    .mockResolvedValueOnce({
      id: 'insp',
      vehicleId: 'veh',
      createdAt: new Date('2026-05-04T10:00:00Z'),
      nextTestDue,
      inspectorName: 'ZZ Anna Berg',
      items: [],
    } as never)
    .mockResolvedValueOnce(newer as never)
}

beforeEach(() => {
  findInspection.mockReset()
  statuses.updateMany.mockReset().mockResolvedValue({ count: 0 })
  statuses.createMany.mockReset().mockResolvedValue({ count: 1 })
})

describe('completing an inspection with a next test date', () => {
  it('gives a vehicle without a date this one, as if typed on the vehicle', async () => {
    inspectionWith(due)
    await finishInspection('org', 'user', 'insp')
    expect(statuses.createMany).toHaveBeenCalledWith({
      data: [
        { vehicleId: 'veh', organizationId: 'org', dueAt: due, source: 'manual', found: true },
      ],
      // A registry's own date is a row that is there already, and stays.
      skipDuplicates: true,
    })
  })

  it("replaces only the workshop's own date, or an empty one", async () => {
    inspectionWith(due)
    statuses.updateMany.mockResolvedValue({ count: 1 })
    await finishInspection('org', 'user', 'insp')
    expect(statuses.updateMany).toHaveBeenCalledWith({
      where: {
        vehicleId: 'veh',
        organizationId: 'org',
        OR: [{ source: { in: ['manual', 'inspection'] } }, { dueAt: null }],
      },
      data: { dueAt: due, source: 'manual', lastError: null },
    })
    expect(statuses.createMany).not.toHaveBeenCalled()
  })

  it.each([
    ['nobody picked a date', null, null],
    ['the vehicle has a newer inspection', due, { id: 'newer' }],
  ])('leaves the vehicle alone when %s', async (_why, nextTestDue, newer) => {
    inspectionWith(nextTestDue, newer)
    await finishInspection('org', 'user', 'insp')
    expect(statuses.updateMany).not.toHaveBeenCalled()
    expect(statuses.createMany).not.toHaveBeenCalled()
  })
})
