/**
 * Multi-tenancy isolation tests: Customers & Inventory Parts
 *
 * Verifies that a user from Org A cannot read, modify, or delete customers or
 * inventory parts belonging to Org B.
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

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>()
  return { ...actual, default: actual, unlink: vi.fn().mockResolvedValue(undefined) }
})

vi.mock('@/lib/features', () => ({
  getFeatures: vi.fn().mockResolvedValue({ maxCustomers: 1000 }),
  FeatureGatedError: class FeatureGatedError extends Error {
    constructor(feature: string, msg: string) {
      super(msg)
    }
  },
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

// The Reference / PO field is off here, as it is for every workshop that has
// not asked for it; the rest of the module is the real one.
vi.mock('@/features/customer-reference/Lib/referenceSetting', async (original) => ({
  ...(await original<typeof import('@/features/customer-reference/Lib/referenceSetting')>()),
  isCustomerReferenceEnabled: vi.fn(async () => false),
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
    // The gallery is rewritten in one transaction; its steps are the mocks below.
    // Deleting a customer runs as a callback, so its values go with it.
    $transaction: vi.fn(async (steps: unknown): Promise<unknown> => {
      if (typeof steps === 'function') return steps((await import('@/lib/db')).db)
      return Array.isArray(steps) ? Promise.all(steps) : steps
    }),
    customFieldValue: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    // The stock helper's one statement, which reports the new balance.
    $queryRaw: vi.fn(),
    stockMovement: { createMany: vi.fn() },
    user: { findUnique: vi.fn() },
    customer: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    // Whether the customer kept jobs from a vehicle that has a new owner.
    serviceRecord: { findFirst: vi.fn(async () => null) },
    inventoryPart: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
      update: vi.fn(),
    },
    storedImage: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  },
}))

import { getCachedSession, getCachedMembership } from '@/lib/cached-session'
import { db } from '@/lib/db'
import {
  getCustomer,
  getCustomers,
  updateCustomer,
  deleteCustomer,
} from '@/features/customers/Actions/customerActions'
import {
  getInventoryPart,
  updateInventoryPart,
  deleteInventoryPart,
  adjustInventoryStock,
} from '@/features/inventory/Actions/inventoryActions'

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

const ORG_A_CUSTOMER = {
  id: 'cust-a',
  organizationId: ORG_A,
  name: 'Alice Smith',
  email: 'alice@example.com',
  phone: null,
  address: null,
  company: null,
  notes: null,
  vehicles: [],
}

const ORG_A_PART = {
  id: 'part-a',
  organizationId: ORG_A,
  name: 'Oil Filter',
  quantity: 10,
  unitCost: 5,
  sellPrice: 10,
  isArchived: false,
  imageUrl: null,
}

beforeEach(() => {
  vi.resetAllMocks()
  // Re-set storedImage defaults after reset (used by inventory gallery operations)
  vi.mocked(db.storedImage.findMany).mockResolvedValue([])
  vi.mocked(db.storedImage.deleteMany).mockResolvedValue({ count: 0 } as any)
  vi.mocked(db.storedImage.createMany).mockResolvedValue({ count: 0 } as any)
})

// ---------------------------------------------------------------------------
// Customer read isolation
// ---------------------------------------------------------------------------

describe('getCustomer — cross-org isolation', () => {
  it("returns null (no data) when requesting another org's customer", async () => {
    setupOrgAOwner()
    vi.mocked(db.customer.findFirst).mockResolvedValue(null)

    const result = await getCustomer(`${ORG_B}-customer-id`)

    expect(result.success).toBe(true)
    expect(result.data).toBeNull()
  })

  it("returns customer data when requesting the caller's own customer", async () => {
    setupOrgAOwner()
    vi.mocked(db.customer.findFirst).mockResolvedValue(ORG_A_CUSTOMER as any)

    const result = await getCustomer('cust-a')

    expect(result.success).toBe(true)
    expect((result.data as any).id).toBe('cust-a')
  })

  it("read query always scopes to the caller's organizationId", async () => {
    setupOrgAOwner()
    vi.mocked(db.customer.findFirst).mockResolvedValue(ORG_A_CUSTOMER as any)

    await getCustomer('cust-a')

    expect(vi.mocked(db.customer.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// Customer list isolation
// ---------------------------------------------------------------------------

describe('getCustomers — org scoping', () => {
  it("list query always scopes to the caller's organizationId", async () => {
    setupOrgAOwner()
    vi.mocked(db.customer.findMany).mockResolvedValue([ORG_A_CUSTOMER] as any)

    await getCustomers()

    expect(vi.mocked(db.customer.findMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })

  it("returns only the caller's own customers", async () => {
    setupOrgAOwner()
    vi.mocked(db.customer.findMany).mockResolvedValue([ORG_A_CUSTOMER] as any)

    const result = await getCustomers()

    expect(result.success).toBe(true)
    expect(result.data).toHaveLength(1)
    expect((result.data as any)[0].organizationId).toBe(ORG_A)
  })
})

// ---------------------------------------------------------------------------
// Customer update isolation
// ---------------------------------------------------------------------------

describe('updateCustomer — cross-org isolation', () => {
  it("returns error when targeting another org's customer", async () => {
    setupOrgAOwner()
    // updateMany with org filter matches 0 rows for a cross-org customer id
    vi.mocked(db.customer.updateMany).mockResolvedValue({ count: 0 } as any)

    const result = await updateCustomer({ id: `${ORG_B}-customer-id`, name: 'Hacked' })

    expect(result.success).toBe(false)
  })

  it('update query always includes organizationId to prevent cross-org writes', async () => {
    setupOrgAOwner()
    vi.mocked(db.customer.updateMany).mockResolvedValue({ count: 1 } as any)

    await updateCustomer({ id: 'cust-a', name: 'Alice Updated' })

    expect(vi.mocked(db.customer.updateMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })

  it("successfully updates the caller's own customer", async () => {
    setupOrgAOwner()
    vi.mocked(db.customer.updateMany).mockResolvedValue({ count: 1 } as any)

    const result = await updateCustomer({ id: 'cust-a', name: 'Alice Updated' })

    expect(result.success).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Customer delete isolation
// ---------------------------------------------------------------------------

describe('deleteCustomer — cross-org isolation', () => {
  it("returns error when deleting another org's customer", async () => {
    setupOrgAOwner()
    // deleteMany with org filter matches 0 rows for a cross-org customer id
    vi.mocked(db.customer.deleteMany).mockResolvedValue({ count: 0 } as any)

    const result = await deleteCustomer(`${ORG_B}-customer-id`)

    expect(result.success).toBe(false)
  })

  it('delete query always includes organizationId to prevent cross-org deletes', async () => {
    setupOrgAOwner()
    vi.mocked(db.customer.deleteMany).mockResolvedValue({ count: 1 } as any)

    await deleteCustomer('cust-a')

    expect(vi.mocked(db.customer.deleteMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })

  it("successfully deletes the caller's own customer", async () => {
    setupOrgAOwner()
    vi.mocked(db.customer.deleteMany).mockResolvedValue({ count: 1 } as any)

    const result = await deleteCustomer('cust-a')

    expect(result.success).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Inventory read isolation
// ---------------------------------------------------------------------------

describe('getInventoryPart — cross-org isolation', () => {
  it("returns 'Part not found' error when requesting another org's inventory part", async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue(null)

    const result = await getInventoryPart(`${ORG_B}-part-id`)

    expect(result.success).toBe(false)
    expect(result.error).toBe('Part not found')
  })

  it("returns part data when requesting the caller's own part", async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue(ORG_A_PART as any)

    const result = await getInventoryPart('part-a')

    expect(result.success).toBe(true)
    expect((result.data as any).id).toBe('part-a')
  })

  it("read query always scopes to the caller's organizationId", async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue(ORG_A_PART as any)

    await getInventoryPart('part-a')

    expect(vi.mocked(db.inventoryPart.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// Inventory update isolation
// ---------------------------------------------------------------------------

describe('updateInventoryPart — cross-org isolation', () => {
  it("returns 'Part not found' error when targeting another org's part (count check enforced)", async () => {
    setupOrgAOwner()
    // updateMany with org filter matches 0 rows — action checks count and throws
    vi.mocked(db.inventoryPart.updateMany).mockResolvedValue({ count: 0 } as any)

    const result = await updateInventoryPart({ id: `${ORG_B}-part-id`, name: 'Hacked' })

    expect(result.success).toBe(false)
    expect(result.error).toBe('Part not found')
  })

  it('update query always includes organizationId to prevent cross-org writes', async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue({ id: 'part-a' } as any)
    vi.mocked(db.inventoryPart.updateMany).mockResolvedValue({ count: 1 } as any)

    await updateInventoryPart({ id: 'part-a', name: 'Updated Filter' })

    expect(vi.mocked(db.inventoryPart.updateMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })

  it("successfully updates the caller's own inventory part", async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue({ id: 'part-a' } as any)
    vi.mocked(db.inventoryPart.updateMany).mockResolvedValue({ count: 1 } as any)

    const result = await updateInventoryPart({ id: 'part-a', name: 'Updated Filter' })

    expect(result.success).toBe(true)
    expect((result.data as any).updated).toBe(true)
  })

  it("never touches another org's gallery: the part is checked before its images", async () => {
    setupOrgAOwner()
    // The gallery rows are keyed by the part alone, so without the ownership
    // check a part id from org B rewrote org B's gallery and deleted its files.
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue(null)

    const result = await updateInventoryPart({
      id: `${ORG_B}-part-id`,
      gallery: [{ url: `/api/protected/files/${ORG_A}/inventory/new.jpg` }],
    })

    expect(result.success).toBe(false)
    expect(result.error).toBe('Part not found')
    expect(vi.mocked(db.inventoryPart.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: `${ORG_B}-part-id`, organizationId: ORG_A }),
      })
    )
    expect(vi.mocked(db.storedImage.deleteMany)).not.toHaveBeenCalled()
    expect(vi.mocked(db.storedImage.createMany)).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Inventory delete isolation
// ---------------------------------------------------------------------------

describe('deleteInventoryPart — cross-org isolation', () => {
  it("returns 'Part not found' error when targeting another org's part (count check enforced)", async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue(null) // no imageUrl to clean
    vi.mocked(db.inventoryPart.deleteMany).mockResolvedValue({ count: 0 } as any)

    const result = await deleteInventoryPart(`${ORG_B}-part-id`)

    expect(result.success).toBe(false)
    expect(result.error).toBe('Part not found')
  })

  it('delete query always includes organizationId to prevent cross-org deletes', async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue({ imageUrl: null } as any)
    vi.mocked(db.inventoryPart.deleteMany).mockResolvedValue({ count: 1 } as any)

    await deleteInventoryPart('part-a')

    expect(vi.mocked(db.inventoryPart.deleteMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })

  it("successfully deletes the caller's own inventory part", async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue({ imageUrl: null, gallery: [] } as any)
    vi.mocked(db.inventoryPart.deleteMany).mockResolvedValue({ count: 1 } as any)

    const result = await deleteInventoryPart('part-a')

    expect(result.success).toBe(true)
    expect((result.data as any).deleted).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Inventory stock adjustment isolation
// ---------------------------------------------------------------------------

describe('adjustInventoryStock — cross-org isolation', () => {
  it("returns 'Part not found' error when targeting another org's part", async () => {
    setupOrgAOwner()
    // findFirst with organizationId filter returns null for cross-org part
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue(null)

    const result = await adjustInventoryStock({ id: `${ORG_B}-part-id`, adjustment: 10 })

    expect(result.success).toBe(false)
    expect(result.error).toBe('Part not found')
  })

  it('ownership findFirst always includes organizationId', async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue(null)

    await adjustInventoryStock({ id: 'part-x', adjustment: 5 })

    expect(vi.mocked(db.inventoryPart.findFirst)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: ORG_A }),
      })
    )
  })

  it('inventory update is never called when ownership check fails', async () => {
    setupOrgAOwner()
    vi.mocked(db.inventoryPart.findFirst).mockResolvedValue(null)

    await adjustInventoryStock({ id: `${ORG_B}-part-id`, adjustment: 99 })

    expect(vi.mocked(db.$queryRaw)).not.toHaveBeenCalled()
  })

  /** The part before the change, and as the transaction finds it afterwards. */
  function partGoesTo(quantity: number) {
    // resetAllMocks takes the transaction's body with it.
    vi.mocked(db.$transaction).mockImplementation((async (run: any) => run(db)) as any)
    vi.mocked(db.inventoryPart.findFirst)
      .mockResolvedValueOnce({ ...ORG_A_PART, trackStock: true } as any)
      .mockResolvedValueOnce({ quantity, trackStock: true } as any)
    vi.mocked(db.$queryRaw).mockResolvedValue([{ quantity }] as any)
  }

  it("successfully adjusts stock for the caller's own part", async () => {
    setupOrgAOwner()
    partGoesTo(15)

    const result = await adjustInventoryStock({ id: 'part-a', adjustment: 5 })

    expect(result.success).toBe(true)
    expect((result.data as any).quantity).toBe(15)
  })

  it('stock adjustment query includes organizationId for defense-in-depth', async () => {
    setupOrgAOwner()
    partGoesTo(15)

    await adjustInventoryStock({ id: 'part-a', adjustment: 5 })

    const [sql, ...values] = vi.mocked(db.$queryRaw).mock.calls[0] as unknown as [string[], ...any]
    expect(sql.join('?')).toContain('"organizationId" = ?')
    expect(values).toContain(ORG_A)
  })

  it("returns 'Insufficient stock' error when adjustment would make quantity negative", async () => {
    setupOrgAOwner()
    // quantity is 10, adjustment is -15 → would go to -5
    partGoesTo(-5)

    const result = await adjustInventoryStock({ id: 'part-a', adjustment: -15 })

    expect(result.success).toBe(false)
    expect(result.error).toBe('Insufficient stock')
  })
})
