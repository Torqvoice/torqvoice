/**
 * Tests for createInspection server action.
 *
 * Covers:
 * - Technician lookup by memberId (not userId directly as technicianId)
 * - Vehicle and template ownership verification
 * - Template items are copied into inspection items
 * - Graceful handling when user has no technician record
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

vi.mock('@/lib/notification-bus', () => ({
  notificationBus: { emit: vi.fn() },
}))

vi.mock('@/lib/document-lock.server', () => ({ assertInvoiceEditable: vi.fn() }))

vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    vehicle: { findFirst: vi.fn() },
    inspectionTemplate: { findFirst: vi.fn() },
    technician: { findFirst: vi.fn() },
    inspection: { findFirst: vi.fn() },
    inspectionItem: { createMany: vi.fn() },
    serviceRecord: { findFirst: vi.fn() },
    appSetting: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { getCachedSession, getCachedMembership } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { assertInvoiceEditable } from '@/lib/document-lock.server'
import { createInspection } from '@/features/inspections/Actions/inspectionActions'

const mockSession = vi.mocked(getCachedSession)
const mockMembership = vi.mocked(getCachedMembership)

const ORG = 'org-1'
const USER_ID = 'user-1'
const TECH_ID = 'tech-1'
const VEHICLE_ID = 'veh-1'
const TEMPLATE_ID = 'tmpl-1'

function setupAuth() {
  mockSession.mockResolvedValue({ user: { id: USER_ID, email: 'tech@example.com' } } as any)
  mockMembership.mockResolvedValue({
    organizationId: ORG,
    role: 'owner',
    roleId: null,
    customRole: null,
  } as any)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as any)
}

const TEMPLATE_WITH_ITEMS = {
  id: TEMPLATE_ID,
  organizationId: ORG,
  sections: [
    {
      name: 'Brakes',
      sortOrder: 0,
      items: [
        { name: 'Front pads', sortOrder: 0 },
        { name: 'Rear pads', sortOrder: 1 },
      ],
    },
    {
      name: 'Tires',
      sortOrder: 1,
      items: [{ name: 'Tread depth', sortOrder: 0 }],
    },
  ],
}

beforeEach(() => {
  vi.resetAllMocks()
})

// ---------------------------------------------------------------------------
// Technician lookup — the bug that caused FK constraint violation
// ---------------------------------------------------------------------------

describe('createInspection — technician lookup', () => {
  it('looks up technician by memberId (not userId as technicianId)', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      id: VEHICLE_ID,
      organizationId: ORG,
    } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue(TEMPLATE_WITH_ITEMS as any)
    vi.mocked(db.technician.findFirst).mockResolvedValue({ id: TECH_ID } as any)

    const mockCreate = vi.fn().mockResolvedValue({ id: 'insp-1' })
    const mockCreateMany = vi.fn()
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({ inspection: { create: mockCreate }, inspectionItem: { createMany: mockCreateMany } })
    )

    await createInspection({ vehicleId: VEHICLE_ID, templateId: TEMPLATE_ID })

    // Technician must be looked up by userId, not used directly as technicianId
    expect(vi.mocked(db.technician.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: USER_ID,
          organizationId: ORG,
          isActive: true,
        }),
      })
    )
  })

  it('uses the technician.id (not userId) as technicianId in the inspection', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      id: VEHICLE_ID,
      organizationId: ORG,
    } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue(TEMPLATE_WITH_ITEMS as any)
    vi.mocked(db.technician.findFirst).mockResolvedValue({ id: TECH_ID } as any)

    const mockCreate = vi.fn().mockResolvedValue({ id: 'insp-1' })
    const mockCreateMany = vi.fn()
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({ inspection: { create: mockCreate }, inspectionItem: { createMany: mockCreateMany } })
    )

    await createInspection({ vehicleId: VEHICLE_ID, templateId: TEMPLATE_ID })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          technicianId: TECH_ID, // Must be technician.id, NOT userId
        }),
      })
    )
  })

  it('sets technicianId to null when user has no technician record', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      id: VEHICLE_ID,
      organizationId: ORG,
    } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue(TEMPLATE_WITH_ITEMS as any)
    vi.mocked(db.technician.findFirst).mockResolvedValue(null)

    const mockCreate = vi.fn().mockResolvedValue({ id: 'insp-1' })
    const mockCreateMany = vi.fn()
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({ inspection: { create: mockCreate }, inspectionItem: { createMany: mockCreateMany } })
    )

    await createInspection({ vehicleId: VEHICLE_ID, templateId: TEMPLATE_ID })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          technicianId: null,
        }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// Vehicle and template ownership
// ---------------------------------------------------------------------------

describe('createInspection — ownership verification', () => {
  it('rejects when vehicle does not belong to the org', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(null)

    const result = await createInspection({ vehicleId: 'other-veh', templateId: TEMPLATE_ID })

    expect(result.success).toBe(false)
    expect(result.error).toBe('Vehicle not found')
    expect(vi.mocked(db.$transaction)).not.toHaveBeenCalled()
  })

  it('rejects when template does not belong to the org', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      id: VEHICLE_ID,
      organizationId: ORG,
    } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue(null)

    const result = await createInspection({ vehicleId: VEHICLE_ID, templateId: 'other-tmpl' })

    expect(result.success).toBe(false)
    expect(result.error).toBe('Template not found')
    expect(vi.mocked(db.$transaction)).not.toHaveBeenCalled()
  })

  it("scopes vehicle lookup to the caller's organizationId", async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(null)

    await createInspection({ vehicleId: VEHICLE_ID, templateId: TEMPLATE_ID })

    expect(vi.mocked(db.vehicle.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG }),
      })
    )
  })

  it("scopes template lookup to the caller's organizationId", async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      id: VEHICLE_ID,
      organizationId: ORG,
    } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue(null)

    await createInspection({ vehicleId: VEHICLE_ID, templateId: TEMPLATE_ID })

    expect(vi.mocked(db.inspectionTemplate.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// Template items are copied correctly
// ---------------------------------------------------------------------------

describe('createInspection — template item copying', () => {
  it('copies all template items into inspection items', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      id: VEHICLE_ID,
      organizationId: ORG,
    } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue(TEMPLATE_WITH_ITEMS as any)
    vi.mocked(db.technician.findFirst).mockResolvedValue({ id: TECH_ID } as any)

    const mockCreate = vi.fn().mockResolvedValue({ id: 'insp-1' })
    const mockCreateMany = vi.fn()
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({ inspection: { create: mockCreate }, inspectionItem: { createMany: mockCreateMany } })
    )

    await createInspection({ vehicleId: VEHICLE_ID, templateId: TEMPLATE_ID })

    // 3 items total: 2 from Brakes + 1 from Tires
    expect(mockCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            name: 'Front pads',
            section: 'Brakes',
            inspectionId: 'insp-1',
          }),
          expect.objectContaining({ name: 'Rear pads', section: 'Brakes', inspectionId: 'insp-1' }),
          expect.objectContaining({
            name: 'Tread depth',
            section: 'Tires',
            inspectionId: 'insp-1',
          }),
        ]),
      })
    )
  })

  it('assigns globally unique sortOrder across sections', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      id: VEHICLE_ID,
      organizationId: ORG,
    } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue(TEMPLATE_WITH_ITEMS as any)
    vi.mocked(db.technician.findFirst).mockResolvedValue({ id: TECH_ID } as any)

    const mockCreate = vi.fn().mockResolvedValue({ id: 'insp-1' })
    const mockCreateMany = vi.fn()
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({ inspection: { create: mockCreate }, inspectionItem: { createMany: mockCreateMany } })
    )

    await createInspection({ vehicleId: VEHICLE_ID, templateId: TEMPLATE_ID })

    const items = mockCreateMany.mock.calls[0][0].data
    // Section 0 items: sortOrder 0, 1; Section 1 items: sortOrder 1000
    expect(items[0].sortOrder).toBe(0) // Brakes[0]
    expect(items[1].sortOrder).toBe(1) // Brakes[1]
    expect(items[2].sortOrder).toBe(1000) // Tires[0]
  })
})

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

describe('createInspection — input validation', () => {
  it('rejects empty vehicleId', async () => {
    setupAuth()

    const result = await createInspection({ vehicleId: '', templateId: TEMPLATE_ID })

    expect(result.success).toBe(false)
  })

  it('rejects empty templateId', async () => {
    setupAuth()

    const result = await createInspection({ vehicleId: VEHICLE_ID, templateId: '' })

    expect(result.success).toBe(false)
  })

  it('accepts optional mileage', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      id: VEHICLE_ID,
      organizationId: ORG,
    } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue(TEMPLATE_WITH_ITEMS as any)
    vi.mocked(db.technician.findFirst).mockResolvedValue({ id: TECH_ID } as any)

    const mockCreate = vi.fn().mockResolvedValue({ id: 'insp-1' })
    const mockCreateMany = vi.fn()
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({ inspection: { create: mockCreate }, inspectionItem: { createMany: mockCreateMany } })
    )

    await createInspection({ vehicleId: VEHICLE_ID, templateId: TEMPLATE_ID, mileage: 50000 })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ mileage: 50000 }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// Started from a job, with the mileage read off the dashboard
// ---------------------------------------------------------------------------

describe('createInspection from a work order', () => {
  const start = async (jobMileage: number | null, locked = false) => {
    setupAuth()
    vi.mocked(assertInvoiceEditable).mockImplementation(async () => {
      if (locked) throw new Error('Locked')
    })
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      id: VEHICLE_ID,
      organizationId: ORG,
    } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue(TEMPLATE_WITH_ITEMS as any)
    const job = { id: 'job-1', inspectionId: null, vehicleId: VEHICLE_ID, mileage: jobMileage }
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(job as any)
    const written: Record<string, unknown> = {}
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        $queryRaw: vi.fn(async () => [job]),
        inspection: { create: vi.fn(async () => ({ id: 'insp-1' })) },
        inspectionItem: { createMany: vi.fn() },
        serviceRecord: {
          findFirst: vi.fn(async ({ select }: any) =>
            select?.startDateTime ? { startDateTime: null, serviceDate: new Date() } : null
          ),
          aggregate: vi.fn(async () => ({ _max: { mileage: null } })),
          updateMany: vi.fn(async ({ data }: any) => {
            Object.assign(written, data)
            return { count: 1 }
          }),
        },
        vehicle: {
          findFirst: vi.fn(async () => ({
            mileage: 50000,
            readingJobId: null,
            readingBeforeJob: null,
          })),
          updateMany: vi.fn(async () => ({ count: 1 })),
        },
      })
    )
    const result = await createInspection({
      vehicleId: VEHICLE_ID,
      templateId: TEMPLATE_ID,
      mileage: 52300,
      serviceRecordId: 'job-1',
    })
    expect(result.error).toBeUndefined()
    return written
  }

  it('puts the mileage on the job too, so nobody types it twice', async () => {
    expect(await start(null)).toEqual({ inspectionId: 'insp-1', mileage: 52300 })
  })

  it('leaves a mileage the job already has alone', async () => {
    expect(await start(52000)).toEqual({ inspectionId: 'insp-1' })
  })
  it('leaves a locked invoice as the customer has it', async () => {
    expect(await start(null, true)).toEqual({ inspectionId: 'insp-1' })
  })
})

describe('createInspection: the next test date', () => {
  const start = async (nextTestMonths: number | null) => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({ id: VEHICLE_ID } as any)
    vi.mocked(db.inspectionTemplate.findFirst).mockResolvedValue({
      ...TEMPLATE_WITH_ITEMS,
      nextTestMonths,
    } as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.timezone', value: 'America/Vancouver' },
    ] as any)
    const create = vi.fn().mockResolvedValue({ id: 'insp-1' })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({ inspection: { create }, inspectionItem: { createMany: vi.fn() } })
    )
    const result = await createInspection({ vehicleId: VEHICLE_ID, templateId: TEMPLATE_ID })
    expect(result.success).toBe(true)
    return create.mock.calls[0][0].data.nextTestDue
  }

  it("is the checklist's interval from today, on the workshop's calendar", async () => {
    // The evening of 4 May in Vancouver, already 5 May in UTC.
    vi.useFakeTimers({ now: new Date('2026-05-05T03:00:00Z'), toFake: ['Date'] })
    try {
      expect(await start(12)).toEqual(new Date('2027-05-04T07:00:00Z'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('is left for somebody to choose when the checklist has none', async () => {
    expect(await start(null)).toBeNull()
  })
})
