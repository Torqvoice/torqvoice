/**
 * @vitest-environment node
 *
 * "Create Work Order" on a vehicle's observations. The job was made with tax 0
 * and a labor rate of 0, so typed hours came to nothing and the invoice went
 * out without tax, and the observations were deleted from the vehicle. The job
 * now starts like any other, and the observations stay, pointing at it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, createDraftRecord, logAudit } = vi.hoisted(() => {
  const client = {
    user: { findUnique: vi.fn() },
    vehicle: { findFirst: vi.fn() },
    appSetting: { findMany: vi.fn() },
    vehicleFinding: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    serviceRecord: { findFirst: vi.fn() },
    serviceLabor: { createMany: vi.fn() },
    $transaction: vi.fn(),
  }
  return { db: client, createDraftRecord: vi.fn(), logAudit: vi.fn() }
})
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'a@b.c' } })),
  getCachedMembership: vi.fn(async () => ({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAudit }))
vi.mock('@/features/vehicles/Lib/createDraftRecord', () => ({ createDraftRecord }))

import { createWorkOrderFromFindings } from '@/features/vehicles/Actions/createWorkOrderFromFindings'
import { reopenFinding, resolveFinding } from '@/features/vehicles/Actions/findingActions'

const found = (id: string, description: string, notes: string | null = null) => ({
  id,
  description,
  notes,
  vehicleId: 'v1',
  faultCode: null,
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  db.user.findUnique.mockResolvedValue({ isSuperAdmin: false })
  db.vehicle.findFirst.mockResolvedValue({ id: 'v1', customer: { taxExempt: true } })
  db.appSetting.findMany.mockResolvedValue([{ key: 'workshop.defaultLaborRate', value: '850' }])
  db.vehicleFinding.findMany.mockResolvedValue([
    found('f2', 'Wiper blades torn'),
    found('f1', 'Front pads worn', '2 mm left'),
  ])
  db.vehicleFinding.updateMany.mockResolvedValue({ count: 2 })
  db.$transaction.mockImplementation(async (run: (tx: typeof db) => unknown) => run(db))
  createDraftRecord.mockResolvedValue({ id: 'job-1', invoiceNumber: 'WO-7' })
})

describe('a work order from observations', () => {
  it('starts like any new job, with a line per observation at the labor rate', async () => {
    const result = await createWorkOrderFromFindings({ vehicleId: 'v1', findingIds: ['f1', 'f2'] })

    expect(result).toMatchObject({ success: true, data: { id: 'job-1' } })
    // Tax and the rest come from the workshop, and the customer's exemption counts.
    expect(createDraftRecord).toHaveBeenCalledWith(
      { organizationId: 'org-1', userId: 'user-1' },
      expect.objectContaining({ vehicleId: 'v1', customerExempt: true, title: null })
    )
    expect(db.serviceLabor.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ description: 'Front pads worn - 2 mm left', rate: 850, hours: 0 }),
      expect.objectContaining({ description: 'Wiper blades torn', rate: 850, taxable: true }),
    ])
  })

  it('uses the hourly rate agreed with the customer', async () => {
    db.vehicle.findFirst.mockResolvedValue({
      id: 'v1',
      customer: { taxExempt: false, laborRate: 700 },
    })
    await createWorkOrderFromFindings({ vehicleId: 'v1', findingIds: ['f1', 'f2'] })

    const lines = db.serviceLabor.createMany.mock.calls[0][0].data
    expect(lines.map((line: { rate: number }) => line.rate)).toEqual([700, 700])
  })

  it('keeps the observations on the vehicle, pointing at the job', async () => {
    await createWorkOrderFromFindings({ vehicleId: 'v1', findingIds: ['f1', 'f2'] })

    expect(db.vehicleFinding.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['f1', 'f2'] }, vehicleId: 'v1', status: { not: 'resolved' } },
      data: { status: 'resolved', resolvedServiceRecordId: 'job-1' },
    })
  })

  it('makes no job when somebody else has just put them on one', async () => {
    db.vehicleFinding.updateMany.mockResolvedValue({ count: 0 })

    const result = await createWorkOrderFromFindings({ vehicleId: 'v1', findingIds: ['f1', 'f2'] })

    expect(result.success).toBe(false)
    expect(result.error).toBe('These observations are already on a work order')
  })

  it("makes nothing on another workshop's vehicle", async () => {
    db.vehicle.findFirst.mockResolvedValue(null)

    const result = await createWorkOrderFromFindings({ vehicleId: 'v9', findingIds: ['f1'] })

    expect(result.success).toBe(false)
    expect(createDraftRecord).not.toHaveBeenCalled()
  })
})

describe('an observation put on a job, and taken back', () => {
  it("is never pointed at another workshop's job", async () => {
    db.vehicleFinding.findFirst.mockResolvedValue(found('f1', 'Front pads worn'))
    db.serviceRecord.findFirst.mockResolvedValue(null)

    const result = await resolveFinding({ id: 'f1', resolvedServiceRecordId: 'theirs' })

    expect(result.success).toBe(false)
    expect(db.serviceRecord.findFirst.mock.calls[0][0].where).toEqual({
      id: 'theirs',
      organizationId: 'org-1',
    })
    expect(db.vehicleFinding.update).not.toHaveBeenCalled()
  })

  it('is open again and off the job', async () => {
    db.vehicleFinding.findFirst.mockResolvedValue(found('f1', 'Front pads worn'))
    db.vehicleFinding.update.mockResolvedValue(found('f1', 'Front pads worn'))

    expect((await reopenFinding('f1')).success).toBe(true)
    expect(db.vehicleFinding.update).toHaveBeenCalledWith({
      where: { id: 'f1' },
      data: { status: 'open', resolvedServiceRecordId: null },
    })
  })
})
