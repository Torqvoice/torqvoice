/**
 * The tables a person makes for their own dashboard find the rows they show.
 *
 * A filter on the customer missed counter sales, which name their customer
 * without a vehicle, a filter on the date looked at another date than the one
 * in the Date column, and parts put away in the archive still turned up.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Pacific/Auckland' }))
vi.mock('@/lib/db', () => ({
  db: {
    serviceRecord: { findMany: vi.fn(async () => []) },
    inventoryPart: { findMany: vi.fn(async () => []) },
  },
}))

import { runEntityQuery } from '@/features/dashboard/custom-cards/server-registry'
import { db } from '@/lib/db'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

/** Enough of a Prisma `where` to say whether a row is found. */
function matches(row: Any, where: Any): boolean {
  return Object.entries(where).every(([key, want]: [string, Any]) => {
    if (key === 'AND') return want.every((w: Any) => matches(row, w))
    if (key === 'OR') return want.some((w: Any) => matches(row, w))
    const value = row?.[key] ?? null
    if (want === null || typeof want !== 'object') return value === want
    if ('contains' in want) {
      return value !== null && value.toLowerCase().includes(want.contains.toLowerCase())
    }
    if ('gte' in want || 'lt' in want) {
      return value !== null && !(want.gte && value < want.gte) && !(want.lt && value >= want.lt)
    }
    return value !== null && matches(value, want)
  })
}

const base = { organizationId: 'org-1', invoiceDate: null, startDateTime: null, customerId: null }
const lisa = { name: 'Lisa Martinez' }
const JOBS = [
  {
    ...base,
    title: 'Counter sale',
    customerId: 'c1',
    customer: lisa,
    vehicle: null,
    serviceDate: new Date('2026-12-08T01:00:00Z'),
  },
  {
    ...base,
    title: 'Brakes',
    customer: null,
    vehicle: { customer: lisa },
    serviceDate: new Date('2026-10-02T01:00:00Z'),
    startDateTime: new Date('2026-10-02T01:00:00Z'),
    // Midnight on 23 December in Auckland.
    invoiceDate: new Date('2026-12-22T11:00:00Z'),
  },
  {
    ...base,
    title: 'Somebody else',
    customer: null,
    vehicle: { customer: { name: 'Mike' } },
    serviceDate: new Date('2026-12-30T01:00:00Z'),
    invoiceDate: new Date('2026-12-01T01:00:00Z'),
  },
]

async function found(field: string, operator: string, value: string) {
  await runEntityQuery(
    { entity: 'workOrders', filters: [{ field, operator, value }], columns: ['title'], limit: 10 },
    'org-1'
  )
  const where = (vi.mocked(db.serviceRecord.findMany).mock.calls[0][0] as Any).where
  return JOBS.filter((j) => matches(j, where)).map((j) => j.title)
}

beforeEach(() => vi.clearAllMocks())

describe('a dashboard table of work orders', () => {
  it("finds a customer's counter sales as well as the jobs on their vehicles", async () => {
    expect(await found('customer', 'contains', 'lisa')).toEqual(['Counter sale', 'Brakes'])
  })

  it('filters on the date it shows, on the workshop calendar', async () => {
    expect(await found('serviceDate', 'after', '2026-12-23')).toEqual(['Brakes'])
  })

  it('counts the whole of the last day when it is before a date', async () => {
    expect(await found('serviceDate', 'before', '2026-12-08')).toEqual([
      'Counter sale',
      'Somebody else',
    ])
  })
})

it('leaves archived parts out of a dashboard table of parts', async () => {
  await runEntityQuery({ entity: 'inventory', filters: [], columns: ['name'], limit: 10 }, 'org-1')
  expect((vi.mocked(db.inventoryPart.findMany).mock.calls[0][0] as Any).where).toMatchObject({
    organizationId: 'org-1',
    isArchived: false,
  })
})
