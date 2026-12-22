/**
 * Tests for work order (service record) creation.
 *
 * Covers both creation flows:
 * - createServiceRecord: Full service record with parts, labor, attachments
 * - createDraftServiceRecord: Quick draft from workboard with technician assignment
 *
 * Key areas:
 * - Vehicle ownership verification
 * - Invoice number generation
 * - Technician resolution (by ID, by default setting, fallback)
 * - Parts inventory deduction
 * - Vehicle mileage update
 * - Org scoping
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/workshop-timezone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workshop-timezone')>()),
  workshopTimeZone: async () => 'UTC',
}))

vi.mock('@/lib/invoice-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/invoice-utils')>()),
  resolveInvoicePrefix: vi.fn((p: string) => {
    const now = new Date()
    return p
      .replace('{year}', now.getFullYear().toString())
      .replace('{month}', String(now.getMonth() + 1).padStart(2, '0'))
  }),
}))

// The number is read from the mocked db: a test's own transaction holds only
// what the job writes. The lock around it is tested on PostgreSQL, in
// db/recurring-invoices.db.test.ts.
vi.mock('@/lib/job-number', async (original) => {
  const actual = await original<typeof import('@/lib/job-number')>()
  return {
    ...actual,
    takeJobNumber: (_tx: unknown, input: Parameters<typeof actual.nextJobNumber>[0]) =>
      actual.nextJobNumber(input),
  }
})

vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    vehicle: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    appSetting: { findMany: vi.fn(), updateMany: vi.fn() },
    organization: { findUnique: vi.fn() },
    // findMany: a draft with no stated time is placed in the first free slot,
    // which means reading what is already booked.
    serviceRecord: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    inspection: { findMany: vi.fn() },
    technician: { findFirst: vi.fn() },
    // The workshop's closed days and time off, read with what is booked.
    workshopClosure: { findMany: vi.fn() },
    technicianAbsence: { findMany: vi.fn() },
    // The highest number already issued in the workshop's format.
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}))

import { getCachedSession, getCachedMembership } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { createServiceRecord } from '@/features/vehicles/Actions/serviceActions'
import { createDraftServiceRecord } from '@/features/vehicles/Actions/createDraftServiceRecord'

const mockSession = vi.mocked(getCachedSession)
const mockMembership = vi.mocked(getCachedMembership)

const ORG = 'org-1'
const USER_ID = 'user-1'
const VEHICLE_ID = 'veh-1'
const TECH_ID = 'tech-1'

const VEHICLE = {
  id: VEHICLE_ID,
  organizationId: ORG,
  mileage: 50000,
  readingJobId: null,
  readingBeforeJob: null,
}

function setupAuth() {
  mockSession.mockResolvedValue({ user: { id: USER_ID, email: 'user@example.com' } } as any)
  mockMembership.mockResolvedValue({
    organizationId: ORG,
    role: 'owner',
    roleId: null,
    customRole: null,
  } as any)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false, name: 'Test User' } as any)
}

function setupCommonMocks() {
  vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([])
  vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Test Shop' } as any)
  vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null) // no previous records
  vi.mocked(db.$queryRaw).mockResolvedValue([{ highest: null }] as any)
  vi.mocked(db.vehicle.update).mockResolvedValue(VEHICLE as any)
  // The vehicle's reading is moved by the shared rule, which sets it only on
  // the vehicle as it read it (compare and set).
  vi.mocked(db.vehicle.updateMany).mockImplementation((async ({ where, data }: any) => ({
    count: where.mileage === VEHICLE.mileage && data.mileage > VEHICLE.mileage ? 1 : 0,
  })) as any)
}

beforeEach(() => {
  vi.resetAllMocks()
  // An empty shop unless a test says otherwise, so slot-finding has something
  // to read and every other test keeps asserting what it always did.
  vi.mocked(db.serviceRecord.findMany).mockResolvedValue([])
  vi.mocked(db.inspection.findMany).mockResolvedValue([])
  vi.mocked(db.workshopClosure.findMany).mockResolvedValue([])
  vi.mocked(db.technicianAbsence.findMany).mockResolvedValue([])
  // A transaction writes to the mocked db, unless a test hands it its own.
  vi.mocked(db.$transaction).mockImplementation((async (fn: any) => fn(db)) as any)
  // Nothing yet in the workshop's number format.
  vi.mocked(db.$queryRaw).mockResolvedValue([{ highest: null }] as any)
})

// ---------------------------------------------------------------------------
// createServiceRecord — vehicle ownership
// ---------------------------------------------------------------------------

describe('createServiceRecord — vehicle ownership', () => {
  it('rejects when vehicle does not belong to org', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(null)

    const result = await createServiceRecord({
      vehicleId: 'other-veh',
      title: 'Oil Change',
    })

    expect(result.success).toBe(false)
    expect(result.error).toBe('Vehicle not found')
    expect(vi.mocked(db.$transaction)).not.toHaveBeenCalled()
  })

  it("scopes vehicle lookup to caller's organizationId", async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(null)

    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Oil Change' })

    expect(vi.mocked(db.vehicle.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// createServiceRecord — invoice number generation
// ---------------------------------------------------------------------------

describe('createServiceRecord — invoice number', () => {
  it('generates invoice number starting at 1001 when no previous records', async () => {
    setupAuth()
    setupCommonMocks()

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-1' })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )

    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Oil Change' })

    const year = new Date().getFullYear()
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          invoiceNumber: `${year}-1001`,
        }),
      })
    )
  })

  it('continues from the highest number in the format, not from the newest job', async () => {
    setupAuth()
    setupCommonMocks()
    const year = new Date().getFullYear()
    vi.mocked(db.$queryRaw).mockResolvedValue([{ highest: '1005' }] as any)
    // The newest job is numbered in another format; it used to decide the number.
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue({ invoiceNumber: 'XT-1018' } as any)

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-2' })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )

    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Brake Service' })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          invoiceNumber: `${year}-1006`,
        }),
      })
    )
  })

  it('uses custom prefix from settings', async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.invoicePrefix', value: 'INV-' } as any,
    ])

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-3' })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )

    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Test' })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          invoiceNumber: expect.stringContaining('INV-'),
        }),
      })
    )
  })

  it('respects an explicitly empty prefix instead of falling back to the default', async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.invoicePrefix', value: '' } as any,
    ])

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-4' })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )

    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Test' })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          invoiceNumber: '1001',
        }),
      })
    )
  })

  /** "Next invoice number" set to 5000, and the transaction the job is written in. */
  function withNextNumber(create: ReturnType<typeof vi.fn>) {
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.invoiceStartNumber', value: '5000' } as any,
    ])
    const txUpdateMany = vi.fn()
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
        appSetting: { updateMany: txUpdateMany },
      })
    )
    return txUpdateMany
  }

  it('spends "Next invoice number" in the transaction that writes the job', async () => {
    setupAuth()
    setupCommonMocks()
    const year = new Date().getFullYear()
    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-5' })
    const txUpdateMany = withNextNumber(mockCreate)

    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Test' })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ invoiceNumber: `${year}-5000` }) })
    )
    expect(txUpdateMany).toHaveBeenCalledWith({
      where: { organizationId: ORG, key: 'workshop.invoiceStartNumber' },
      data: { value: '' },
    })
    expect(db.appSetting.updateMany).not.toHaveBeenCalled()
  })

  it('keeps "Next invoice number" when the job cannot be written', async () => {
    setupAuth()
    setupCommonMocks()
    const txUpdateMany = withNextNumber(vi.fn().mockRejectedValue(new Error('insert failed')))

    const result = await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Test' })

    expect(result.success).toBe(false)
    expect(txUpdateMany).not.toHaveBeenCalled()
    expect(db.appSetting.updateMany).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// createServiceRecord — parts and inventory
// ---------------------------------------------------------------------------

describe('createServiceRecord — parts and inventory', () => {
  it('creates part items in the transaction', async () => {
    setupAuth()
    setupCommonMocks()

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-parts' })
    const mockPartCreateMany = vi.fn()
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: mockPartCreateMany },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )

    await createServiceRecord({
      vehicleId: VEHICLE_ID,
      title: 'Brake Job',
      partItems: [{ name: 'Brake Pads', quantity: 2, unitPrice: 45, total: 90 }],
      subtotal: 90,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 90,
    })

    expect(mockPartCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            name: 'Brake Pads',
            quantity: 2,
            serviceRecordId: 'sr-parts',
          }),
        ]),
      })
    )
  })

  it('deducts inventory stock when part has inventoryPartId', async () => {
    setupAuth()
    setupCommonMocks()

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-inv' })
    const mockInvFind = vi
      .fn()
      .mockResolvedValue({ id: 'inv-1', quantity: 10, organizationId: ORG })
    // Stock moves via an atomic `UPDATE ... RETURNING`; params arrive as
    // (strings, decrement, inventoryPartId, organizationId).
    const mockQueryRaw = vi.fn().mockResolvedValue([{ quantity: 9 }])
    const mockMovementCreateMany = vi.fn().mockResolvedValue({ count: 1 })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: mockInvFind },
        stockMovement: { createMany: mockMovementCreateMany },
        $queryRaw: mockQueryRaw,
      })
    )

    await createServiceRecord({
      vehicleId: VEHICLE_ID,
      title: 'Service',
      partItems: [
        { name: 'Oil Filter', quantity: 1, unitPrice: 15, total: 15, inventoryPartId: 'inv-1' },
      ],
      subtotal: 15,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 15,
    })

    // Stock is deducted atomically and scoped to the org.
    expect(mockQueryRaw).toHaveBeenCalledTimes(1)
    const [, decrement, partId, orgId] = mockQueryRaw.mock.calls[0]
    expect(decrement).toBe(1)
    expect(partId).toBe('inv-1')
    expect(orgId).toBe(ORG)

    // ...and the movement is mirrored into the audit ledger.
    expect(mockMovementCreateMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          inventoryPartId: 'inv-1',
          organizationId: ORG,
          delta: -1,
          quantityAfter: 9,
          reason: 'service_record',
          serviceRecordId: 'sr-inv',
        }),
      ],
    })
  })

  it('allows stock to go negative when consuming more than on hand (reversible over-consumption)', async () => {
    setupAuth()
    setupCommonMocks()

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-neg' })
    const mockInvFind = vi.fn().mockResolvedValue({ id: 'inv-2', quantity: 1, organizationId: ORG })
    // 1 on hand, 5 consumed -> the DB returns the resulting negative balance.
    const mockQueryRaw = vi.fn().mockResolvedValue([{ quantity: -4 }])
    const mockMovementCreateMany = vi.fn().mockResolvedValue({ count: 1 })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: mockInvFind },
        stockMovement: { createMany: mockMovementCreateMany },
        $queryRaw: mockQueryRaw,
      })
    )

    await createServiceRecord({
      vehicleId: VEHICLE_ID,
      title: 'Service',
      partItems: [
        { name: 'Rare Part', quantity: 5, unitPrice: 100, total: 500, inventoryPartId: 'inv-2' },
      ],
      subtotal: 500,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 500,
    })

    // Decrement the full 5 (1 on hand -> -4). Clamping at 0 would corrupt the
    // count once the record is later edited or deleted, so the true signed
    // value is kept.
    const [, decrement] = mockQueryRaw.mock.calls[0]
    expect(decrement).toBe(5)
    // The ledger records the true signed balance, including going negative.
    expect(mockMovementCreateMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ delta: -5, quantityAfter: -4 })],
    })
  })
})

// ---------------------------------------------------------------------------
// createServiceRecord — vehicle mileage update
// ---------------------------------------------------------------------------

describe('createServiceRecord — vehicle mileage', () => {
  const START = new Date('2026-11-19T09:00:00Z')

  function createdJob(id: string) {
    const mockCreate = vi
      .fn()
      .mockResolvedValue({ id, vehicleId: VEHICLE_ID, startDateTime: START, serviceDate: START })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        // The vehicle's reading is decided in a transaction of its own,
        // under the vehicle's row lock; it reads the same tables.
        $queryRaw: async () => [],
        serviceRecord: {
          create: mockCreate,
          findFirst: db.serviceRecord.findFirst,
          aggregate: vi.fn(async () => ({ _max: { mileage: null } })),
        },
        vehicle: db.vehicle,
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )
  }

  /** What the vehicle's reading was set to, if it was. */
  const movedTo = () => {
    const moved = vi
      .mocked(db.vehicle.updateMany)
      .mock.calls.map(([args]) => args as any)
      .filter((args) => args.data.mileage > VEHICLE.mileage)
    return moved.length ? moved[0].data.mileage : null
  }

  it('updates vehicle mileage when service mileage is higher', async () => {
    setupAuth()
    setupCommonMocks()
    createdJob('sr-mile')

    const result = await createServiceRecord({
      vehicleId: VEHICLE_ID,
      title: 'Service',
      mileage: 55000, // higher than vehicle's 50000
    })

    expect(result.success).toBe(true)
    expect(movedTo()).toBe(55000)
    // Scoped to the workshop, set only on the vehicle as it was read, and
    // remembering the job that set it and what the vehicle read before.
    expect(vi.mocked(db.vehicle.updateMany)).toHaveBeenCalledWith({
      where: {
        id: VEHICLE_ID,
        organizationId: ORG,
        mileage: VEHICLE.mileage,
        readingJobId: null,
      },
      data: { mileage: 55000, readingJobId: 'sr-mile', readingBeforeJob: VEHICLE.mileage },
    })
  })

  it('does not downgrade vehicle mileage when service mileage is lower', async () => {
    setupAuth()
    setupCommonMocks()
    createdJob('sr-low')

    const result = await createServiceRecord({
      vehicleId: VEHICLE_ID,
      title: 'Service',
      mileage: 40000, // lower than vehicle's 50000
    })

    // Saved all the same: a lower reading is never refused.
    expect(result.success).toBe(true)
    expect(movedTo()).toBeNull()
    expect(vi.mocked(db.vehicle.update)).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.not.objectContaining({ mileage: 40000 }) })
    )
  })

  it('leaves the vehicle alone when a later job already carries a reading', async () => {
    setupAuth()
    setupCommonMocks()
    createdJob('sr-backdated')
    // The only job the rule asks about is one dated after this, with a reading.
    vi.mocked(db.serviceRecord.findFirst).mockImplementation((async ({ where }: any) =>
      where?.mileage && 'not' in where.mileage ? { id: 'sr-later' } : null) as any)

    const result = await createServiceRecord({
      vehicleId: VEHICLE_ID,
      title: 'Service',
      mileage: 55000,
    })

    expect(result.success).toBe(true)
    expect(vi.mocked(db.vehicle.updateMany)).not.toHaveBeenCalled()
  })

  it('writes no reading for a job created without one', async () => {
    setupAuth()
    setupCommonMocks()
    createdJob('sr-none')

    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Service' })

    expect(vi.mocked(db.vehicle.updateMany)).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// createServiceRecord — labor items
// ---------------------------------------------------------------------------

describe('createServiceRecord — labor items', () => {
  it('creates labor items in the transaction', async () => {
    setupAuth()
    setupCommonMocks()

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-labor' })
    const mockLaborCreateMany = vi.fn()
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        // The vehicle's reading is decided in a transaction of its own,
        // under the vehicle's row lock; it reads the same tables.
        $queryRaw: async () => [],
        serviceRecord: {
          create: mockCreate,
          findFirst: db.serviceRecord.findFirst,
          aggregate: vi.fn(async () => ({ _max: { mileage: null } })),
        },
        vehicle: db.vehicle,
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: mockLaborCreateMany },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )

    await createServiceRecord({
      vehicleId: VEHICLE_ID,
      title: 'Full Service',
      laborItems: [
        { description: 'Oil change labor', hours: 0.5, rate: 80, total: 40 },
        { description: 'Brake inspection', hours: 1, rate: 80, total: 80 },
      ],
      subtotal: 120,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 120,
    })

    expect(mockLaborCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ description: 'Oil change labor', serviceRecordId: 'sr-labor' }),
          expect.objectContaining({ description: 'Brake inspection', serviceRecordId: 'sr-labor' }),
        ]),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// createServiceRecord — input validation
// ---------------------------------------------------------------------------

describe('createServiceRecord — input validation', () => {
  it('rejects missing title', async () => {
    setupAuth()

    const result = await createServiceRecord({ vehicleId: VEHICLE_ID })

    expect(result.success).toBe(false)
  })

  it('rejects empty title', async () => {
    setupAuth()

    const result = await createServiceRecord({ vehicleId: VEHICLE_ID, title: '' })

    expect(result.success).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// createDraftServiceRecord — technician assignment
// ---------------------------------------------------------------------------

describe('createDraftServiceRecord — technician resolution', () => {
  it('uses explicit technicianId when provided', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([])
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Test Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    vi.mocked(db.technician.findFirst).mockResolvedValue({
      id: TECH_ID,
      name: 'John Mechanic',
    } as any)

    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-tech' } as any)

    await createDraftServiceRecord(VEHICLE_ID, undefined, undefined, TECH_ID)

    expect(vi.mocked(db.serviceRecord.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          technicianId: TECH_ID,
          techName: 'John Mechanic',
        }),
      })
    )
  })

  it('falls back to default technician from settings when no technicianId provided', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.defaultTechnician', value: 'Default Tech' } as any,
    ])
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    // First call: default tech lookup by name, second call: tech name lookup by id
    vi.mocked(db.technician.findFirst)
      .mockResolvedValueOnce({ id: 'default-tech-id', name: 'Default Tech' } as any)
      .mockResolvedValueOnce({ name: 'Default Tech' } as any)

    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-default' } as any)

    await createDraftServiceRecord(VEHICLE_ID)

    expect(vi.mocked(db.technician.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: ORG,
          name: 'Default Tech',
          isActive: true,
        }),
      })
    )

    expect(vi.mocked(db.serviceRecord.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          technicianId: 'default-tech-id',
        }),
      })
    )
  })

  it('creates record without technician when no tech found', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([])
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)

    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-notech' } as any)

    await createDraftServiceRecord(VEHICLE_ID)

    expect(vi.mocked(db.serviceRecord.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({
          technicianId: expect.any(String),
        }),
      })
    )
  })

  it('rejects when vehicle does not belong to org', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(null)

    const result = await createDraftServiceRecord('other-veh')

    expect(result.success).toBe(false)
    expect(result.error).toBe('Vehicle not found')
  })

  it("scopes vehicle lookup to caller's organizationId", async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(null)

    await createDraftServiceRecord(VEHICLE_ID)

    expect(vi.mocked(db.vehicle.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// createDraftServiceRecord — default datetime
// ---------------------------------------------------------------------------

describe('createDraftServiceRecord — scheduling', () => {
  it('defaults to 1 hour duration when no endDateTime provided', async () => {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([])
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)

    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-time' } as any)

    const start = new Date(2026, 2, 8, 9, 0, 0)
    await createDraftServiceRecord(VEHICLE_ID, start)

    expect(vi.mocked(db.serviceRecord.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          startDateTime: start,
          endDateTime: new Date(start.getTime() + 3600000), // +1 hour
        }),
      })
    )
  })

  /**
   * The slot finder books on the workshop's wall clock, not the server's, so
   * these tests pin the workshop to UTC and read the answer in UTC. Without
   * that the assertions held only on a machine whose own zone was UTC, and
   * drifted by the local offset everywhere else.
   */
  const SHOP_HOURS = [
    { key: 'workboard.workDayStart', value: '08:30' },
    { key: 'workshop.timezone', value: 'UTC' },
  ] as any[]

  /**
   * A draft with no stated time used to land on today at opening time, which
   * is usually an hour that has already gone, and every job created that day
   * got the same one. It now takes the first slot the shop can actually take
   * it, which is opening time only when opening time is still ahead.
   */
  it("books a new job into the shop's opening hour when the day has not started", async () => {
    vi.useFakeTimers()
    // A Tuesday, before the shop opens at 08:30.
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 1, 6, 0, 0)))
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue(SHOP_HOURS)
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-daystart' } as any)

    await createDraftServiceRecord(VEHICLE_ID)

    const createCall = vi.mocked(db.serviceRecord.create).mock.calls[0][0] as any
    const startDT: Date = createCall.data.startDateTime
    expect(startDT.getUTCHours()).toBe(8)
    expect(startDT.getUTCMinutes()).toBe(30)
    vi.useRealTimers()
  })

  it('does not offer an hour that has already passed', async () => {
    vi.useFakeTimers()
    // Same Tuesday, but the shop has been open for hours.
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 1, 11, 0, 0)))
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue(SHOP_HOURS)
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-now' } as any)

    await createDraftServiceRecord(VEHICLE_ID)

    const createCall = vi.mocked(db.serviceRecord.create).mock.calls[0][0] as any
    const startDT: Date = createCall.data.startDateTime
    expect(startDT.getUTCHours()).toBe(11)
    vi.useRealTimers()
  })

  /**
   * A customer asking for a day through the portal names a day, not a time.
   * The day used to be passed as the start time, so the job was booked from
   * midnight to one in the morning. It now takes the first free slot that day.
   */
  it('books a day the customer asked for from its opening, not at midnight', async () => {
    vi.useFakeTimers()
    // Tuesday 1 September, 11:00; the customer asked for Monday 7 September.
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 1, 11, 0, 0)))
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue(SHOP_HOURS)
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-asked' } as any)

    const asked = new Date(Date.UTC(2026, 8, 7, 0, 0, 0))
    await createDraftServiceRecord(VEHICLE_ID, undefined, undefined, undefined, undefined, asked)

    const createCall = vi.mocked(db.serviceRecord.create).mock.calls[0][0] as any
    const startDT: Date = createCall.data.startDateTime
    expect(startDT.toISOString()).toBe('2026-09-07T08:30:00.000Z')
    vi.useRealTimers()
  })

  it("does not book over the default technician's job on the asked-for day", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 1, 11, 0, 0)))
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      ...SHOP_HOURS,
      { key: 'workshop.defaultTechnician', value: 'Default Tech' },
    ])
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    vi.mocked(db.technician.findFirst)
      .mockResolvedValueOnce({ id: 'default-tech-id', name: 'Default Tech' } as any)
      .mockResolvedValue({ name: 'Default Tech' } as any)
    // The default technician already has the morning of Monday 7 September.
    vi.mocked(db.serviceRecord.findMany).mockResolvedValue([
      {
        id: 'busy',
        title: 'Clutch',
        startDateTime: new Date(Date.UTC(2026, 8, 7, 8, 30)),
        endDateTime: new Date(Date.UTC(2026, 8, 7, 11, 0)),
        technicianId: 'default-tech-id',
        helpers: [],
        workBayId: null,
        vehicle: null,
      },
    ] as any)
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-default-busy' } as any)

    const asked = new Date(Date.UTC(2026, 8, 7, 0, 0, 0))
    await createDraftServiceRecord(VEHICLE_ID, undefined, undefined, undefined, undefined, asked)

    const createCall = vi.mocked(db.serviceRecord.create).mock.calls[0][0] as any
    expect(createCall.data.technicianId).toBe('default-tech-id')
    expect(createCall.data.startDateTime.toISOString()).toBe('2026-09-07T11:00:00.000Z')
    vi.useRealTimers()
  })

  it('ignores an asked-for day that has already gone and books the next free slot', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 1, 11, 0, 0)))
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue(SHOP_HOURS)
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-past' } as any)

    const past = new Date(Date.UTC(2026, 7, 20, 0, 0, 0))
    await createDraftServiceRecord(VEHICLE_ID, undefined, undefined, undefined, undefined, past)

    const createCall = vi.mocked(db.serviceRecord.create).mock.calls[0][0] as any
    const startDT: Date = createCall.data.startDateTime
    expect(startDT.toISOString().slice(0, 13)).toBe('2026-09-01T11')
    vi.useRealTimers()
  })

  it('steps past a booking the technician already has', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 1, 6, 0, 0)))
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue(SHOP_HOURS)
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    // The technician named in the booking is one of the workshop's own; a
    // stranger's id is refused before any slot is looked for.
    vi.mocked(db.technician.findFirst).mockResolvedValue({ name: 'Tech' } as any)
    vi.mocked(db.serviceRecord.findMany).mockResolvedValue([
      {
        id: 'busy',
        title: 'Existing',
        startDateTime: new Date(Date.UTC(2026, 8, 1, 8, 30)),
        endDateTime: new Date(Date.UTC(2026, 8, 1, 10, 0)),
        technicianId: TECH_ID,
        helpers: [],
        workBayId: null,
        vehicle: null,
      } as any,
    ])
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-after' } as any)

    await createDraftServiceRecord(VEHICLE_ID, undefined, undefined, TECH_ID)

    const createCall = vi.mocked(db.serviceRecord.create).mock.calls[0][0] as any
    const startDT: Date = createCall.data.startDateTime
    expect(startDT.getUTCHours()).toBe(10)
    expect(startDT.getUTCMinutes()).toBe(0)
    vi.useRealTimers()
  })
})

// ---------------------------------------------------------------------------
// Tax injection — both creation actions read settings + customer.taxExempt
// at creation time. These tests prove the wiring (lib/tax math is locked
// separately in src/__tests__/lib/tax.test.ts).
// ---------------------------------------------------------------------------

describe('createServiceRecord — tax injection', () => {
  it("inherits the org's workshop.taxInclusive setting when caller doesn't pass it", async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      ...VEHICLE,
      customer: { taxExempt: false },
    } as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.taxInclusive', value: 'true' } as any,
    ])

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-incl' })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )

    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Test' })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ taxInclusive: true }),
      })
    )
  })

  it('respects an explicit taxInclusive value from the caller (overrides org default)', async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      ...VEHICLE,
      customer: { taxExempt: false },
    } as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.taxInclusive', value: 'true' } as any,
    ])

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-explicit' })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )

    // Caller explicitly passes taxInclusive: false. Should be respected.
    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Test', taxInclusive: false })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ taxInclusive: false }),
      })
    )
  })

  it('forces taxRate=0 and taxAmount=0 when the customer is tax exempt', async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      ...VEHICLE,
      customer: { taxExempt: true },
    } as any)

    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-exempt' })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )

    // Caller passes a non-zero rate; the exempt flag must override it.
    await createServiceRecord({
      vehicleId: VEHICLE_ID,
      title: 'Test',
      taxRate: 25,
      taxAmount: 50,
    })

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ taxRate: 0, taxAmount: 0 }),
      })
    )
  })
})

describe('createDraftServiceRecord — tax injection', () => {
  it('injects the org default tax rate from settings', async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      ...VEHICLE,
      customer: { taxExempt: false },
    } as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.defaultTaxRate', value: '25' } as any,
      { key: 'workshop.taxEnabled', value: 'true' } as any,
    ])
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'draft-1' } as any)

    await createDraftServiceRecord(VEHICLE_ID)

    expect(vi.mocked(db.serviceRecord.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ taxRate: 25 }),
      })
    )
  })

  it('injects taxInclusive=true from the org setting', async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      ...VEHICLE,
      customer: { taxExempt: false },
    } as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.defaultTaxRate', value: '25' } as any,
      { key: 'workshop.taxEnabled', value: 'true' } as any,
      { key: 'workshop.taxInclusive', value: 'true' } as any,
    ])
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'draft-incl' } as any)

    await createDraftServiceRecord(VEHICLE_ID)

    expect(vi.mocked(db.serviceRecord.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ taxInclusive: true }),
      })
    )
  })

  it("forces taxRate=0 when the vehicle's customer is tax exempt", async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      ...VEHICLE,
      customer: { taxExempt: true },
    } as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.defaultTaxRate', value: '25' } as any,
      { key: 'workshop.taxEnabled', value: 'true' } as any,
    ])
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'draft-exempt' } as any)

    await createDraftServiceRecord(VEHICLE_ID)

    // Even though the org default is 25%, the exempt customer overrides it.
    expect(vi.mocked(db.serviceRecord.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ taxRate: 0 }),
      })
    )
  })

  it('uses 0 as the default rate when tax is disabled in settings', async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({
      ...VEHICLE,
      customer: { taxExempt: false },
    } as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue([
      { key: 'workshop.defaultTaxRate', value: '25' } as any,
      { key: 'workshop.taxEnabled', value: 'false' } as any,
    ])
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'draft-disabled' } as any)

    await createDraftServiceRecord(VEHICLE_ID)

    expect(vi.mocked(db.serviceRecord.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ taxRate: 0 }),
      })
    )
  })
})

describe('createDraftServiceRecord — shop fee', () => {
  const FEE_SETTINGS = [
    { key: 'invoice.shopFeeEnabled', value: 'true' },
    { key: 'invoice.shopFeeLabel', value: 'Shop supplies' },
    { key: 'invoice.shopFeeMode', value: 'flat' },
    { key: 'invoice.shopFeeAmount', value: '12.5' },
    { key: 'workshop.defaultTaxRate', value: '25' },
  ]

  function setupDraft(settings: { key: string; value: string }[]) {
    setupAuth()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(VEHICLE as any)
    vi.mocked(db.appSetting.findMany).mockResolvedValue(settings as any)
    vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-fee' } as any)
  }

  it('starts a new work order with the flat fee as its own line, totalled', async () => {
    setupDraft(FEE_SETTINGS)
    await createDraftServiceRecord(VEHICLE_ID, new Date(2026, 2, 8, 9, 0, 0))

    const data = vi.mocked(db.serviceRecord.create).mock.calls[0][0].data as any
    expect(data.laborItems.create).toEqual([
      {
        description: 'Shop supplies',
        hours: 1,
        rate: 12.5,
        total: 12.5,
        pricingType: 'shopFee',
        taxable: true,
      },
    ])
    expect(data.subtotal).toBe(12.5)
    // 25% of 12.50 is 3.125, which is 3.13 on the sheet, so the total is 15.63.
    expect(data.totalAmount).toBe(15.63)
  })

  it('adds nothing when the fee is for quotes only', async () => {
    setupDraft([...FEE_SETTINGS, { key: 'invoice.shopFeeAppliesTo', value: 'quotes' }])
    await createDraftServiceRecord(VEHICLE_ID, new Date(2026, 2, 8, 9, 0, 0))

    const data = vi.mocked(db.serviceRecord.create).mock.calls[0][0].data as any
    expect(data.laborItems).toBeUndefined()
  })

  it('adds nothing when the workshop charges no fee', async () => {
    setupDraft([])
    await createDraftServiceRecord(VEHICLE_ID, new Date(2026, 2, 8, 9, 0, 0))

    const data = vi.mocked(db.serviceRecord.create).mock.calls[0][0].data as any
    expect(data.laborItems).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// Invoice date: a job opened today is not an invoice dated today. The invoice
// is dated the day it is issued, so a new job carries no invoice date unless
// somebody gave it one.
// ---------------------------------------------------------------------------

describe('new work orders and the invoice date', () => {
  function transactionWith(mockCreate: ReturnType<typeof vi.fn>) {
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create: mockCreate },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        inventoryPart: { findFirst: vi.fn(), update: vi.fn() },
      })
    )
  }

  it('leaves the invoice date empty on a job opened without one', async () => {
    setupAuth()
    setupCommonMocks()
    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-1' })
    transactionWith(mockCreate)

    await createServiceRecord({ vehicleId: VEHICLE_ID, title: 'Brakes', serviceDate: '2026-09-03' })

    expect(mockCreate.mock.calls[0][0].data.invoiceDate).toBeNull()
  })

  it('keeps an invoice date the caller chose', async () => {
    setupAuth()
    setupCommonMocks()
    const mockCreate = vi.fn().mockResolvedValue({ id: 'sr-1' })
    transactionWith(mockCreate)

    await createServiceRecord({
      vehicleId: VEHICLE_ID,
      title: 'Brakes',
      serviceDate: '2026-09-03',
      invoiceDate: '2026-09-10',
    })

    expect(mockCreate.mock.calls[0][0].data.invoiceDate).toEqual(new Date('2026-09-10T00:00:00Z'))
  })

  it('opens a draft from the board without an invoice date', async () => {
    setupAuth()
    setupCommonMocks()
    vi.mocked(db.serviceRecord.create).mockResolvedValue({ id: 'sr-draft' } as any)

    await createDraftServiceRecord(VEHICLE_ID)

    const data = vi.mocked(db.serviceRecord.create).mock.calls[0][0].data as any
    expect(data.invoiceDate).toBeUndefined()
    expect(data.serviceDate).toBeInstanceOf(Date)
  })
})
