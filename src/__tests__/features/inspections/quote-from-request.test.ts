/**
 * A quote raised from an inspection is the customer's request when there is
 * one: the checks they ticked and nothing else, with their message on the
 * quote. Without a request it prices every defect, worst first, as before.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, languages } = vi.hoisted(() => ({
  languages: [] as string[],
  db: {
    inspection: { findFirst: vi.fn() },
    inspectionQuoteRequest: { updateMany: vi.fn() },
    // Which inspections stayed with a previous owner; none, unless a test says so.
    appSetting: { findUnique: vi.fn() },
    customer: { findFirst: vi.fn() },
  },
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: { organizationId: string; userId: string }) => Promise<unknown>) => {
    try {
      return { success: true, data: await fn({ organizationId: 'org', userId: 'user' }) }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', () => ({
  getTranslations: async (from: { locale: string }) => {
    languages.push(from.locale)
    return (key: string, params?: Record<string, string>) =>
      params ? `${key}:${Object.values(params).join(',')}` : key
  },
}))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'nb' }))
vi.mock('@/features/quotes/Lib/createQuoteRecord', () => ({
  createQuoteRecord: vi.fn(async () => ({ id: 'quote-1', quoteNumber: 'Q-1' })),
}))
vi.mock('@/lib/files/manager', () => ({ releaseFiles: vi.fn() }))
vi.mock('@/lib/files/collect', () => ({ inspectionFileUrls: vi.fn(async () => []) }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'UTC' }))

import { createQuoteFromInspection } from '@/features/inspections/Actions/inspectionActions'
import { createQuoteRecord } from '@/features/quotes/Lib/createQuoteRecord'

const ITEMS = [
  { id: 'wipers', name: 'Wipers', code: null, notes: null, condition: 'attention', sortOrder: 0 },
  {
    id: 'hose',
    name: 'Brake hose',
    code: '1.1.13',
    notes: 'Chafed',
    condition: 'dangerous',
    sortOrder: 1,
  },
  { id: 'tyres', name: 'Tyres', code: null, notes: null, condition: 'fail', sortOrder: 2 },
  { id: 'horn', name: 'Horn', code: null, notes: null, condition: 'pass', sortOrder: 3 },
]

const inspectionWith = (quoteRequests: unknown[]) => ({
  id: 'insp-1',
  vehicleId: 'veh-1',
  vehicle: {
    id: 'veh-1',
    make: 'Ford',
    model: 'Focus',
    year: 2019,
    customer: { id: 'cust-1' },
  },
  template: { name: 'Annual test' },
  items: ITEMS,
  quoteRequests,
})

const quoteWritten = () =>
  vi.mocked(createQuoteRecord).mock.calls[0][1] as {
    laborItems: { description: string; hours: number; rate: number }[]
    notes?: string
    customerId?: string
  }

/** One stored setting, by how its key begins; every other one is unset. */
const setting = (startsWith: string, value: string) =>
  db.appSetting.findUnique.mockImplementation(async ({ where }) => {
    return where.organizationId_key.key.startsWith(startsWith) ? { value } : null
  })

beforeEach(() => {
  vi.clearAllMocks()
  db.appSetting.findUnique.mockResolvedValue(null)
  languages.length = 0
})

describe('a quote raised from an inspection', () => {
  it('prices every defect, worst first, when nobody asked for anything', async () => {
    db.inspection.findFirst.mockResolvedValue(inspectionWith([]))
    const result = await createQuoteFromInspection('insp-1')
    expect(result.success).toBe(true)
    expect(quoteWritten().laborItems.map((l) => l.description)).toEqual([
      'Annual test',
      '1.1.13 Brake hose: Chafed',
      'Tyres',
      'Wipers',
    ])
    expect(quoteWritten().notes).toBeUndefined()
  })

  it('is for the customer the inspection was done for, also once the vehicle is sold', async () => {
    db.inspection.findFirst.mockResolvedValue(inspectionWith([]))
    await createQuoteFromInspection('insp-1')
    expect(quoteWritten().customerId).toBe('cust-1')

    vi.mocked(createQuoteRecord).mockClear()
    setting('vehicle.keptInspections.', '{"insp-1":"seller"}')
    db.customer.findFirst.mockResolvedValueOnce({ id: 'seller' })
    await createQuoteFromInspection('insp-1')
    expect(quoteWritten().customerId).toBe('seller')
  })

  it('starts every line at the rate agreed with the customer the quote is for', async () => {
    const inspection = inspectionWith([])
    inspection.vehicle.customer = { id: 'cust-1', laborRate: 800 } as { id: string }
    db.inspection.findFirst.mockResolvedValue(inspection)
    setting('workshop.defaultLaborRate', '950')
    await createQuoteFromInspection('insp-1')
    expect(quoteWritten().laborItems.map((l) => l.rate)).toEqual([800, 800, 800, 800])
  })

  it('starts every line at the workshop’s labor rate, with the hours left to fill in', async () => {
    db.inspection.findFirst.mockResolvedValue(inspectionWith([]))
    setting('workshop.defaultLaborRate', '950')
    await createQuoteFromInspection('insp-1')
    expect(quoteWritten().laborItems.map((l) => [l.hours, l.rate])).toEqual([
      [0, 950],
      [0, 950],
      [0, 950],
      [0, 950],
    ])
  })

  it('prices only what the customer ticked, and carries their message', async () => {
    db.inspection.findFirst.mockResolvedValue(
      inspectionWith([
        {
          id: 'req-1',
          message: 'Just the tyres and the horn please',
          selectedItemIds: ['horn', 'tyres'],
        },
      ])
    )
    await createQuoteFromInspection('insp-1')
    // Checklist order, not worst first: the customer's list is the list.
    expect(quoteWritten().laborItems.map((l) => l.description)).toEqual([
      'Annual test',
      'Tyres',
      'Horn',
    ])
    expect(quoteWritten().notes).toBe(
      'quoteFromRequestNote\nquoteCustomerSaid:Just the tyres and the horn please'
    )
  })

  it('falls back to the defects when every requested check is gone', async () => {
    db.inspection.findFirst.mockResolvedValue(
      inspectionWith([{ id: 'req-1', message: null, selectedItemIds: ['deleted-check'] }])
    )
    await createQuoteFromInspection('insp-1')
    expect(quoteWritten().laborItems).toHaveLength(4)
    expect(quoteWritten().notes).toBe('quoteFromRequestNote')
  })

  it('asks the database for the pending request alongside the checks', async () => {
    db.inspection.findFirst.mockResolvedValue(inspectionWith([]))
    await createQuoteFromInspection('insp-1')
    expect(db.inspection.findFirst.mock.calls[0][0].include.quoteRequests).toMatchObject({
      where: { status: 'pending' },
      take: 1,
    })
  })

  it('marks the request answered once the quote exists, and not before', async () => {
    const asked = inspectionWith([{ id: 'req-1', message: null, selectedItemIds: ['tyres'] }])
    db.inspection.findFirst.mockResolvedValue(asked)
    vi.mocked(createQuoteRecord).mockRejectedValueOnce(new Error('Customer not found'))
    expect(await createQuoteFromInspection('insp-1')).toMatchObject({ success: false })
    expect(db.inspectionQuoteRequest.updateMany).not.toHaveBeenCalled()

    expect(await createQuoteFromInspection('insp-1')).toMatchObject({ success: true })
    expect(db.inspectionQuoteRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req-1', organizationId: 'org', status: 'pending' },
      data: { status: 'quoted' },
    })
  })

  it("is worded in the workshop's language, not the signed-in person's", async () => {
    db.inspection.findFirst.mockResolvedValue(inspectionWith([]))
    await createQuoteFromInspection('insp-1')
    expect(languages).toEqual(['nb'])
  })
})
