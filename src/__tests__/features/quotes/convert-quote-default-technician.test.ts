/**
 * A job raised from a quote goes to the workshop's default technician, like
 * any new work order. Before, it went to nobody, so it never showed on the
 * dashboard's "My active jobs" or in the technician app, which list only a
 * technician's own jobs.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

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
    $queryRaw: async () => [],
    user: { findUnique: vi.fn() },
    appSetting: { findMany: vi.fn() },
    quote: { findFirst: vi.fn() },
    vehicle: { findFirst: vi.fn() },
    organization: { findUnique: vi.fn() },
    serviceRecord: { findFirst: vi.fn() },
    technician: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { revalidatePath } from 'next/cache'
import { getCachedSession, getCachedMembership } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { convertQuoteToServiceRecord } from '@/features/quotes/Actions/quoteActions'

const ORG = 'org-1'
const USER_ID = 'user-1'
const VEHICLE_ID = 'veh-1'
const QUOTE_ID = 'quote-1'

type Tech = { id: string; name: string; organizationId: string; isActive: boolean }

/** The technicians table, answering findFirst by the where it is given. */
function technicians(rows: Tech[]) {
  vi.mocked(db.technician.findFirst).mockImplementation((async ({ where }: any) => {
    const row = rows.find(
      (t) =>
        (where.id === undefined || t.id === where.id) &&
        (where.name === undefined || t.name === where.name) &&
        (where.organizationId === undefined || t.organizationId === where.organizationId) &&
        (where.isActive === undefined || t.isActive === where.isActive)
    )
    return row ? { id: row.id, name: row.name } : null
  }) as any)
}

function setup(settings: Record<string, string>) {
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
    partItems: [],
    laborItems: [],
    attachments: [],
  } as any)
  vi.mocked(db.vehicle.findFirst).mockResolvedValue({ id: VEHICLE_ID } as any)
  vi.mocked(db.appSetting.findMany).mockResolvedValue(
    Object.entries(settings).map(([key, value]) => ({ key, value })) as any
  )
  vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as any)
  vi.mocked(db.serviceRecord.findFirst).mockResolvedValue(null as any)

  const create = vi.fn().mockResolvedValue({ id: 'sr-1', vehicleId: VEHICLE_ID })
  vi.mocked(db.$transaction).mockImplementation(async (fn: any) =>
    fn({
      serviceRecord: { create },
      servicePart: { createMany: vi.fn() },
      serviceLabor: { createMany: vi.fn() },
      serviceAttachment: { createMany: vi.fn() },
      quote: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    })
  )
  return create
}

async function convertedJob(settings: Record<string, string>) {
  const create = setup(settings)
  const result = await convertQuoteToServiceRecord(QUOTE_ID, VEHICLE_ID)
  expect(result.success).toBe(true)
  return create.mock.calls[0][0].data
}

describe('converting a quote to a work order: technician', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    technicians([
      { id: 'tech-ola', name: 'Ola', organizationId: ORG, isActive: true },
      { id: 'tech-gone', name: 'Kari', organizationId: ORG, isActive: false },
      { id: 'tech-other', name: 'Per', organizationId: 'org-2', isActive: true },
    ])
  })

  it("gives the job the workshop's default technician", async () => {
    const job = await convertedJob({ 'workshop.defaultTechnicianId': 'tech-ola' })
    expect(job.technicianId).toBe('tech-ola')
    expect(job.techName).toBe('Ola')
  })

  it('finds a default saved by name, as older installs did', async () => {
    const job = await convertedJob({ 'workshop.defaultTechnician': 'Ola' })
    expect(job.technicianId).toBe('tech-ola')
    expect(job.techName).toBe('Ola')
  })

  it('leaves the job unassigned when the workshop has no default', async () => {
    const job = await convertedJob({})
    expect(job.technicianId).toBeUndefined()
    expect(job.techName).toBeUndefined()
    expect(db.technician.findFirst).not.toHaveBeenCalled()
  })

  it('does not assign a default technician who is no longer active', async () => {
    const job = await convertedJob({ 'workshop.defaultTechnicianId': 'tech-gone' })
    expect(job.technicianId).toBeUndefined()
  })

  it("does not assign another workshop's technician", async () => {
    const job = await convertedJob({ 'workshop.defaultTechnicianId': 'tech-other' })
    expect(job.technicianId).toBeUndefined()
    const byName = await convertedJob({ 'workshop.defaultTechnician': 'Per' })
    expect(byName.technicianId).toBeUndefined()
  })

  it('refreshes the dashboard', async () => {
    await convertedJob({ 'workshop.defaultTechnicianId': 'tech-ola' })
    expect(revalidatePath).toHaveBeenCalledWith('/')
  })
})
