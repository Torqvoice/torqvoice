/**
 * @vitest-environment node
 *
 * The search box at the top finds a customer's jobs along with the customer:
 * by the name on the job or on the vehicle's owner, by company and by plate,
 * the last touched first. "See all" opens the work order list on the same
 * words, so both have to ask the same question.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const findJobs = vi.hoisted(() => vi.fn())
const queryRaw = vi.hoisted(() => vi.fn())
vi.mock('@/lib/db', () => {
  const none = { findMany: vi.fn(async () => []) }
  return {
    db: {
      appSetting: none,
      vehicle: none,
      customer: none,
      serviceRecord: { findMany: findJobs },
      inventoryPart: none,
      quote: none,
      reminder: none,
      inspection: none,
      tireSet: none,
      appointment: none,
      $queryRaw: queryRaw,
    },
  }
})
vi.mock('@/lib/viewer-access', () => ({ accessFor: async () => ({ reads: () => true }) }))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (run: (ctx: { organizationId: string }) => Promise<unknown>) => ({
    success: true,
    data: await run({ organizationId: 'org-1' }),
  }),
}))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Pacific/Auckland' }))
vi.mock('@/features/inventory/Lib/tagSearch.server', () => ({
  partIdsWithTagContaining: async () => [],
}))
vi.mock('@/features/tire-hotel/Lib/tireHotelSettings', () => ({
  isTireHotelEnabled: async () => false,
}))
vi.mock('@/features/equipment/Lib/equipmentGate.server', () => ({
  equipmentEnabled: async () => false,
}))

import { globalSearch } from '@/features/search/Actions/searchActions'
import { workOrderListWhere } from '@/features/vehicles/Lib/workOrderList.server'

const has = (word: string) => ({ contains: word, mode: 'insensitive' })

beforeEach(() => {
  findJobs.mockReset().mockResolvedValue([])
  queryRaw.mockReset().mockResolvedValue([])
})

describe('jobs in the search box', () => {
  it('are found by the customer, their company and the plate, last touched first', async () => {
    await globalSearch('hansen brake')
    const { where, orderBy } = findJobs.mock.calls[0][0]
    expect(orderBy[0]).toEqual({ updatedAt: 'desc' })
    expect(where.organizationId).toBe('org-1')
    // Each word somewhere on the job.
    expect(where.AND).toHaveLength(2)
    const customer = { OR: [{ name: has('hansen') }, { company: has('hansen') }] }
    expect(where.AND[0].OR).toEqual(
      expect.arrayContaining([
        { title: has('hansen') },
        { customer },
        { customerId: null, vehicle: { customer } },
        { vehicle: { licensePlate: has('hansen') } },
      ])
    )
  })

  it('are found by the vehicle as the list names it', async () => {
    await globalSearch('2022 toyota')
    const { where } = findJobs.mock.calls[0][0]
    expect(where.AND[0].OR).toContainEqual({ vehicle: { year: 2022 } })
    expect(where.AND[1].OR).toEqual(
      expect.arrayContaining([
        { vehicle: { make: has('toyota') } },
        { vehicle: { model: has('toyota') } },
      ])
    )
  })

  it('are the ones the work order list finds for the same words', async () => {
    queryRaw.mockResolvedValue([{ id: 'car-1', key: 'HU12345' }])
    for (const search of ['hansen brake', 'HU-12345', 'hu 123 45']) {
      findJobs.mockClear()
      await globalSearch(search)
      const { organizationId, ...asked } = findJobs.mock.calls[0][0].where
      const { where } = await workOrderListWhere('org-1', { search, status: 'all' })
      expect(where, search).toEqual({ organizationId, AND: [asked] })
    }
    // The last one is a plate in three pieces.
    expect(findJobs.mock.calls[0][0].where.OR).toContainEqual({
      vehicle: { id: { in: ['car-1'] } },
    })
  })
})
