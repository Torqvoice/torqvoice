/**
 * Multi-tenancy isolation tests: Vehicles & Service Records
 *
 * Verifies that a user from Org A cannot read, modify, or delete data
 * belonging to Org B.  The DB mocks simulate what Prisma returns when a
 * where-clause contains a mismatched organizationId: findFirst → null,
 * updateMany/deleteMany → { count: 0 }.
 *
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

vi.mock('@/lib/resolve-upload-path', () => ({
  resolveUploadPath: vi.fn((url: string) => `/uploads/${url}`),
}))

// These tests are about workshop scoping, not files: the file manager and the
// files a delete collects have tests of their own (src/__tests__/lib/files).
vi.mock('@/lib/files/collect', () => ({
  serviceRecordFileUrls: vi.fn(async () => []),
  inspectionFileUrls: vi.fn(async () => []),
  vehicleFileUrls: vi.fn(async () => []),
  quoteFileUrls: vi.fn(async () => []),
  tireSetFileUrls: vi.fn(async () => []),
  inventoryPartFileUrls: vi.fn(async () => []),
}))
vi.mock('@/lib/files/manager', () => ({
  releaseFiles: vi.fn(async () => ({ removed: [], kept: [], skipped: [] })),
  parseStoredFileUrl: vi.fn(() => null),
}))

// No fleet number and no fields of the workshop's own, as for every workshop
// that has asked for neither.
vi.mock('@/features/vehicles/Lib/fleetNumberSetting', async (original) => ({
  ...(await original<typeof import('@/features/vehicles/Lib/fleetNumberSetting')>()),
  isFleetNumberEnabled: vi.fn(async () => false),
}))
vi.mock('@/features/custom-fields/Lib/getCustomFieldsForPrint', () => ({
  getRecordCustomFieldsForPrint: vi.fn(async () => []),
}))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    appSetting: { findMany: vi.fn() },
    vehicle: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    quote: { findMany: vi.fn().mockResolvedValue([]) },
    serviceRecord: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      delete: vi.fn(),
    },
    serviceAttachment: {
      findFirst: vi.fn(),
      delete: vi.fn(),
    },
    servicePart: { findMany: vi.fn() },
    vehicleFinding: { updateMany: vi.fn() },
    // A deleted job's meter readings stay in the history; none here.
    meterReading: { findMany: vi.fn(async () => []), updateMany: vi.fn() },
    // A deleted work order or quote takes its custom field values with it.
    customFieldValue: { deleteMany: vi.fn() },
    inventoryPart: { updateMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { getCachedSession, getCachedMembership } from '@/lib/cached-session'
import { db } from '@/lib/db'
import {
  getVehicle,
  getVehicles,
  updateVehicle,
  deleteVehicle,
} from '@/features/vehicles/Actions/vehicleActions'
import {
  getServiceRecord,
  deleteServiceRecord,
  deleteServiceAttachment,
} from '@/features/vehicles/Actions/serviceActions'

const mockSession = vi.mocked(getCachedSession)
const mockMembership = vi.mocked(getCachedMembership)
const mockUserFindUnique = vi.mocked(db.user.findUnique)

const ORG_A = 'org-a'
const ORG_B = 'org-b'

function setupOrgAOwner() {
  mockSession.mockResolvedValue({ user: { id: 'user-a', email: 'a@example.com' } } as any)
  mockMembership.mockResolvedValue({
    organizationId: ORG_A,
    role: 'owner',
    roleId: null,
    customRole: null,
  } as any)
  mockUserFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
}

const ORG_A_VEHICLE = {
  id: 'veh-a',
  organizationId: ORG_A,
  make: 'Toyota',
  model: 'Camry',
  year: 2020,
  mileage: 50000,
  imageUrl: null,
  isArchived: false,
  serviceRecords: [],
  notes: [],
  reminders: [],
  customer: null,
  _count: { serviceRecords: 0, notes: 0, reminders: 0 },
}

beforeEach(() => {
  vi.resetAllMocks()
  // Locking is read before any edit to an invoice or quote; no settings
  // rows means locking is off, which is how these tests expect to run.
  vi.mocked(db.appSetting.findMany).mockResolvedValue([] as any)
  // deleteServiceRecord restocks inventory inside a transaction; run the
  // callback against the mock db and default to a record with no parts.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(db.$transaction).mockImplementation(async (cb: any) => cb(db))
  vi.mocked(db.servicePart.findMany).mockResolvedValue([] as any)
  // Deleting a vehicle first reads which work orders go with it.
  vi.mocked(db.serviceRecord.findMany).mockResolvedValue([] as any)
  vi.mocked(db.vehicle.findMany).mockResolvedValue([] as any)
})

// ---------------------------------------------------------------------------
// Vehicle read isolation
// ---------------------------------------------------------------------------

describe('getVehicle — cross-org isolation', () => {
  it("returns null (no data) when requesting another org's vehicle ID", async () => {
    setupOrgAOwner()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(null)

    const result = await getVehicle(`${ORG_B}-vehicle-id`)

    expect(result.success).toBe(true)
    expect(result.data).toBeNull()
  })

  it("returns vehicle data for a vehicle that belongs to the caller's org", async () => {
    setupOrgAOwner()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(ORG_A_VEHICLE as any)
    vi.mocked(db.serviceRecord.findMany).mockResolvedValue([])

    const result = await getVehicle('veh-a')

    expect(result.success).toBe(true)
    expect((result.data as any).id).toBe('veh-a')
  })

  it("db query always scopes vehicles to the caller's organizationId", async () => {
    setupOrgAOwner()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(ORG_A_VEHICLE as any)
    vi.mocked(db.serviceRecord.findMany).mockResolvedValue([])

    await getVehicle('veh-a')

    expect(vi.mocked(db.vehicle.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
    // The lifetime total reads the vehicle's work orders, scoped the same way.
    expect(vi.mocked(db.serviceRecord.findMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ vehicle: { organizationId: ORG_A } }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// Vehicle list isolation
// ---------------------------------------------------------------------------

describe('getVehicles — org scoping', () => {
  it("list query always includes the caller's organizationId in the where clause", async () => {
    setupOrgAOwner()
    vi.mocked(db.vehicle.findMany).mockResolvedValue([ORG_A_VEHICLE] as any)

    await getVehicles()

    expect(vi.mocked(db.vehicle.findMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// Vehicle update isolation
// ---------------------------------------------------------------------------

describe('updateVehicle — cross-org isolation', () => {
  it("returns error when targeting another org's vehicle", async () => {
    setupOrgAOwner()
    // updateMany with org filter matches 0 rows for a cross-org id
    vi.mocked(db.vehicle.updateMany).mockResolvedValue({ count: 0 } as any)

    const result = await updateVehicle({ id: `${ORG_B}-vehicle-id`, make: 'Hacked' })

    expect(result.success).toBe(false)
  })

  it('update query always includes organizationId to prevent cross-org writes', async () => {
    setupOrgAOwner()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(ORG_A_VEHICLE as any)
    vi.mocked(db.vehicle.updateMany).mockResolvedValue({ count: 1 } as any)

    await updateVehicle({ id: 'veh-a', make: 'Toyota' })

    expect(vi.mocked(db.vehicle.updateMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })

  it("successfully updates a vehicle belonging to the caller's org", async () => {
    setupOrgAOwner()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(ORG_A_VEHICLE as any)
    vi.mocked(db.vehicle.updateMany).mockResolvedValue({ count: 1 } as any)

    const result = await updateVehicle({ id: 'veh-a', make: 'Toyota', model: 'Updated' })

    expect(result.success).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Vehicle delete isolation
// ---------------------------------------------------------------------------

describe('deleteVehicle — cross-org isolation', () => {
  it("returns error when deleting another org's vehicle", async () => {
    setupOrgAOwner()
    // findFirst returns null (cross-org vehicle invisible to caller)
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(null)
    // deleteMany with org filter matches 0 rows
    vi.mocked(db.vehicle.deleteMany).mockResolvedValue({ count: 0 } as any)

    const result = await deleteVehicle(`${ORG_B}-vehicle-id`)

    expect(result.success).toBe(false)
  })

  it('delete query always includes organizationId to prevent cross-org deletes', async () => {
    setupOrgAOwner()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({ imageUrl: null, serviceRecords: [] } as any)
    vi.mocked(db.vehicle.deleteMany).mockResolvedValue({ count: 1 } as any)

    await deleteVehicle('veh-a')

    expect(vi.mocked(db.vehicle.deleteMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })

  it("successfully deletes a vehicle belonging to the caller's org", async () => {
    setupOrgAOwner()
    vi.mocked(db.vehicle.findFirst).mockResolvedValue({ imageUrl: null, serviceRecords: [] } as any)
    vi.mocked(db.vehicle.deleteMany).mockResolvedValue({ count: 1 } as any)

    const result = await deleteVehicle('veh-a')

    expect(result.success).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Service record isolation
// ---------------------------------------------------------------------------

describe('getServiceRecord — cross-org isolation', () => {
  it("returns null data (not an error) when querying another org's service record", async () => {
    setupOrgAOwner()
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)

    const result = await getServiceRecord(`${ORG_B}-record-id`)

    // Returns success:true with null data — caller must check for null.
    // Note: inconsistent with getVehicle / getQuote which throw. Not a
    // security issue (no cross-org data is returned) but worth noting.
    expect(result.success).toBe(true)
    expect(result.data).toBeNull()
  })

  it("db query scopes service records to the caller's org", async () => {
    setupOrgAOwner()
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)

    await getServiceRecord('sr-a')

    // Records carry their own organizationId now (counter sales have no
    // vehicle), so scoping is on the record itself.
    expect(vi.mocked(db.serviceRecord.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })

  it("returns service record data when querying the caller's own record", async () => {
    setupOrgAOwner()
    const record = { id: 'sr-a', vehicleId: 'veh-a', title: 'Oil Change' }
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(record as any)

    const result = await getServiceRecord('sr-a')

    expect(result.success).toBe(true)
    expect((result.data as any)?.id).toBe('sr-a')
  })
})

describe('deleteServiceRecord — cross-org isolation', () => {
  it("returns 'Record not found' error when targeting another org's service record", async () => {
    setupOrgAOwner()
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null)

    const result = await deleteServiceRecord(`${ORG_B}-record-id`)

    expect(result.success).toBe(false)
    expect(result.error).toBe('Record not found')
  })

  it("successfully deletes a service record belonging to the caller's org", async () => {
    setupOrgAOwner()
    vi.mocked(db.serviceRecord.findFirst).mockResolvedValue({
      id: 'sr-a',
      vehicleId: 'veh-a',
      attachments: [],
    } as any)
    vi.mocked(db.serviceRecord.delete).mockResolvedValue({} as any)

    const result = await deleteServiceRecord('sr-a')

    expect(result.success).toBe(true)
  })
})

describe('deleteServiceAttachment — cross-org isolation', () => {
  it("returns 'Attachment not found' error when targeting another org's attachment", async () => {
    setupOrgAOwner()
    vi.mocked(db.serviceAttachment.findFirst).mockResolvedValue(null)

    const result = await deleteServiceAttachment(`${ORG_B}-attachment-id`)

    expect(result.success).toBe(false)
    expect(result.error).toBe('Attachment not found')
  })

  it("attachment lookup always scopes through the record's organizationId", async () => {
    setupOrgAOwner()
    vi.mocked(db.serviceAttachment.findFirst).mockResolvedValue(null)

    await deleteServiceAttachment('att-x')

    expect(vi.mocked(db.serviceAttachment.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          serviceRecord: expect.objectContaining({ organizationId: ORG_A }),
        }),
      })
    )
  })

  it("successfully deletes an attachment belonging to the caller's org", async () => {
    setupOrgAOwner()
    vi.mocked(db.serviceAttachment.findFirst).mockResolvedValue({
      id: 'att-a',
      fileUrl: 'uploads/photo.jpg',
      serviceRecord: { vehicleId: 'veh-a', id: 'sr-a' },
    } as any)
    vi.mocked(db.serviceAttachment.delete).mockResolvedValue({} as any)

    const result = await deleteServiceAttachment('att-a')

    expect(result.success).toBe(true)
    expect((result.data as any)?.deleted).toBe(true)
  })
})
