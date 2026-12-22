/**
 * Tests for convertQuoteToServiceRecord — the point at which a quote's parts
 * become real consumption.
 *
 * A quote is only an estimate, so it never moves stock. Converting it to a job
 * is the moment the parts leave the shelf, so the conversion must:
 *   - carry each line's `inventoryPartId` onto the resulting ServicePart, and
 *   - deduct stock exactly once, inside the same transaction.
 *
 * Before this was wired up, converting a quote created the job but left
 * inventory untouched, so stock silently never went down for any workshop that
 * quoted first.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// The equipment a quote is for goes with it; nothing of it here.
vi.mock('@/features/equipment/Lib/equipmentGate.server', () => ({
  equipmentEnabled: async () => false,
}))
vi.mock('@/features/equipment/Lib/equipmentWorkOn.server', () => ({
  copyQuoteEquipmentToJob: vi.fn(),
}))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

vi.mock('@/lib/invoice-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/invoice-utils')>()),
  resolveInvoicePrefix: vi.fn((p: string) => p),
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
    // Nothing yet in the workshop's number format (src/lib/job-number.ts). A plain
    // function, so a reset of the mocks cannot blank it.
    $queryRaw: async () => [],
    user: { findUnique: vi.fn() },
    appSetting: { findMany: vi.fn() },
    quote: { findFirst: vi.fn() },
    vehicle: { findFirst: vi.fn() },
    organization: { findUnique: vi.fn() },
    serviceRecord: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { getCachedSession, getCachedMembership } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { convertQuoteToServiceRecord } from '@/features/quotes/Actions/quoteActions'

const ORG = 'org-1'
const USER_ID = 'user-1'
const VEHICLE_ID = 'veh-1'
const QUOTE_ID = 'quote-1'

function setupAuth() {
  vi.mocked(getCachedSession).mockResolvedValue({
    user: { id: USER_ID, email: 'user@example.com' },
  } as any)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: ORG,
    role: 'owner',
    roleId: null,
    customRole: null,
  } as any)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as any)
}

/** Wire up a quote with the given part lines and capture what conversion does. */
function setupConversion(partItems: any[]) {
  vi.mocked(db.quote.findFirst).mockResolvedValue({
    id: QUOTE_ID,
    quoteNumber: 'Q-1',
    title: 'Brake job',
    description: null,
    subtotal: 100,
    taxRate: 0,
    taxAmount: 0,
    taxInclusive: false,
    totalAmount: 100,
    discountType: null,
    discountValue: 0,
    discountAmount: 0,
    partItems,
    laborItems: [],
    attachments: [],
  } as any)
  vi.mocked(db.vehicle.findFirst).mockResolvedValue({ id: VEHICLE_ID } as any)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([] as any)
  vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
  vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null as any)

  const servicePartCreateMany = vi.fn().mockResolvedValue({ count: partItems.length })
  const quoteUpdateMany = vi.fn().mockResolvedValue({ count: 1 })
  const stockMovementCreateMany = vi.fn().mockResolvedValue({ count: 1 })
  const queryRaw = vi.fn().mockResolvedValue([{ quantity: 7 }])

  vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
    fn({
      serviceRecord: {
        create: vi.fn().mockResolvedValue({
          id: 'sr-1',
          title: 'Brake job',
          invoiceNumber: '1001',
          vehicleId: VEHICLE_ID,
        }),
      },
      servicePart: { createMany: servicePartCreateMany },
      serviceLabor: { createMany: vi.fn() },
      serviceAttachment: { createMany: vi.fn() },
      quote: { updateMany: quoteUpdateMany },
      stockMovement: { createMany: stockMovementCreateMany },
      $queryRaw: queryRaw,
    })
  )

  return { servicePartCreateMany, stockMovementCreateMany, queryRaw, quoteUpdateMany }
}

describe('convertQuoteToServiceRecord — inventory', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupAuth()
  })

  it('deducts stock for quote lines linked to inventory', async () => {
    const { queryRaw } = setupConversion([
      {
        name: 'Brake pad',
        partNumber: 'BP-1',
        quantity: 2,
        unitPrice: 50,
        total: 100,
        excluded: false,
        inventoryPartId: 'inv-1',
      },
    ])

    await convertQuoteToServiceRecord(QUOTE_ID, VEHICLE_ID)

    expect(queryRaw).toHaveBeenCalledTimes(1)
    const [, decrement, partId, orgId] = queryRaw.mock.calls[0]
    expect(decrement).toBe(2)
    expect(partId).toBe('inv-1')
    expect(orgId).toBe(ORG)
  })

  it('carries inventoryPartId onto the created service parts', async () => {
    const { servicePartCreateMany } = setupConversion([
      {
        name: 'Brake pad',
        partNumber: 'BP-1',
        quantity: 2,
        unitPrice: 50,
        total: 100,
        excluded: false,
        inventoryPartId: 'inv-1',
      },
    ])

    await convertQuoteToServiceRecord(QUOTE_ID, VEHICLE_ID)

    expect(servicePartCreateMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ inventoryPartId: 'inv-1', serviceRecordId: 'sr-1' })],
    })
  })

  it('records the movement against the new job in the ledger', async () => {
    const { stockMovementCreateMany } = setupConversion([
      {
        name: 'Brake pad',
        quantity: 2,
        unitPrice: 50,
        total: 100,
        excluded: false,
        inventoryPartId: 'inv-1',
      },
    ])

    await convertQuoteToServiceRecord(QUOTE_ID, VEHICLE_ID)

    expect(stockMovementCreateMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          inventoryPartId: 'inv-1',
          organizationId: ORG,
          delta: -2,
          quantityAfter: 7,
          reason: 'quote_conversion',
          serviceRecordId: 'sr-1',
        }),
      ],
    })
  })

  it('leaves stock alone for free-text lines with no inventory link', async () => {
    const { queryRaw, stockMovementCreateMany } = setupConversion([
      {
        name: 'Shop supplies',
        quantity: 1,
        unitPrice: 10,
        total: 10,
        excluded: false,
        inventoryPartId: null,
      },
    ])

    await convertQuoteToServiceRecord(QUOTE_ID, VEHICLE_ID)

    expect(queryRaw).not.toHaveBeenCalled()
    expect(stockMovementCreateMany).not.toHaveBeenCalled()
  })

  it('does not consume stock for lines excluded from the quote total', async () => {
    const { queryRaw } = setupConversion([
      {
        name: 'Optional wiper',
        quantity: 3,
        unitPrice: 20,
        total: 60,
        excluded: true,
        inventoryPartId: 'inv-9',
      },
    ])

    await convertQuoteToServiceRecord(QUOTE_ID, VEHICLE_ID)

    expect(queryRaw).not.toHaveBeenCalled()
  })
})

describe('convertQuoteToServiceRecord — once only', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupAuth()
  })

  it('refuses a quote that is already converted', async () => {
    const { servicePartCreateMany } = setupConversion([])
    vi.mocked(db.quote.findFirst).mockResolvedValue({ id: QUOTE_ID, status: 'converted' } as any)

    const result = await convertQuoteToServiceRecord(QUOTE_ID, VEHICLE_ID)

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/already converted/)
    expect(servicePartCreateMany).not.toHaveBeenCalled()
  })

  it('claims the quote inside the transaction, so a second click raises no second job', async () => {
    const { quoteUpdateMany, stockMovementCreateMany } = setupConversion([
      {
        name: 'Pad',
        quantity: 1,
        unitPrice: 10,
        total: 10,
        excluded: false,
        inventoryPartId: 'inv-1',
      },
    ])
    // Somebody else converted it between the read and the claim.
    quoteUpdateMany.mockResolvedValue({ count: 0 })

    const result = await convertQuoteToServiceRecord(QUOTE_ID, VEHICLE_ID)

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/already converted/)
    expect(quoteUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: QUOTE_ID, status: { not: 'converted' } }),
      })
    )
    // The transaction threw after the lines were written, so the whole of it
    // rolls back; the stock movement must not be left standing on its own.
    expect(stockMovementCreateMany).toHaveBeenCalledTimes(1)
  })
})

describe('convertQuoteToServiceRecord: the customer reference / PO', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupAuth()
  })

  /** The row the conversion writes for the new job. */
  async function createdJob(quote: Record<string, unknown>) {
    setupConversion([])
    const stored = await vi.mocked(db.quote.findFirst).getMockImplementation()?.()
    vi.mocked(db.quote.findFirst).mockResolvedValue({ ...(stored as object), ...quote } as any)
    const create = vi.fn().mockResolvedValue({
      id: 'sr-1',
      title: 'Brake job',
      invoiceNumber: '1001',
      vehicleId: VEHICLE_ID,
    })
    vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
      fn({
        serviceRecord: { create },
        servicePart: { createMany: vi.fn() },
        serviceLabor: { createMany: vi.fn() },
        serviceAttachment: { createMany: vi.fn() },
        quote: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        stockMovement: { createMany: vi.fn() },
        $queryRaw: vi.fn(),
      })
    )
    const result = await convertQuoteToServiceRecord(QUOTE_ID, VEHICLE_ID)
    expect(result.success).toBe(true)
    return create.mock.calls[0][0].data
  }

  it('goes with the work it was given for, onto the new job', async () => {
    expect((await createdJob({ customerReference: 'PO-48213' })).customerReference).toBe('PO-48213')
  })

  it('is left empty on the job of a quote that had none', async () => {
    expect((await createdJob({ customerReference: null })).customerReference).toBeNull()
  })
})
