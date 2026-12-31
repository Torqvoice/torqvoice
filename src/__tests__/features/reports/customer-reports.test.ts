/**
 * The customer and retention reports, on screen and in the scheduled email.
 *
 * Both went through each customer's vehicles, so a customer who only buys
 * parts over the counter (a sale with no vehicle) had spent nothing and was
 * not even active, while the revenue report counted every sale.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({
  db: { customer: { findMany: vi.fn() }, serviceRecord: { findMany: vi.fn() } },
}))

import { computeCustomers, computeRetention } from '@/features/reports/Lib/customerReports'
import { db } from '@/lib/db'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

const RANGE = { gte: new Date('2026-12-01T00:00:00Z'), lt: new Date('2027-01-01T00:00:00Z') }
const CUSTOMERS = [
  { id: 'counter', name: 'Buys parts', company: null },
  { id: 'driver', name: 'Has a car', company: null },
  { id: 'quiet', name: 'Never came', company: null },
]

const job = (date: string, totalAmount: number, owner: { sale?: string; car?: string }) => ({
  customerId: owner.sale ?? null,
  vehicle: owner.car ? { customerId: owner.car } : null,
  serviceDate: new Date(date),
  startDateTime: null,
  totalAmount,
  cost: 0,
})

function jobs(...rows: ReturnType<typeof job>[]) {
  vi.mocked(db.serviceRecord.findMany).mockResolvedValue(rows as Any)
}

/** Customers who had been in before the window; the second question asked of the customers table. */
let regulars: string[] = []

beforeEach(() => {
  vi.resetAllMocks()
  regulars = []
  vi.mocked(db.customer.findMany).mockImplementation((async ({ where }: Any) =>
    where.id
      ? CUSTOMERS.filter((c) => where.id.in.includes(c.id) && regulars.includes(c.id))
      : CUSTOMERS) as Any)
})

describe('a customer who only buys over the counter', () => {
  it('is active and spent what they paid', async () => {
    jobs(
      job('2026-12-08', 100, { sale: 'counter' }),
      job('2026-12-09', 5000, { sale: 'counter' }),
      job('2026-12-10', 300, { car: 'driver' })
    )
    const report = await computeCustomers('org-1', RANGE)

    expect(report).toMatchObject({ totalCustomers: 3, activeCustomers: 2 })
    expect(report.topCustomers.map((c) => [c.name, c.serviceCount, c.totalSpent])).toEqual([
      ['Buys parts', 2, 5100],
      ['Has a car', 1, 300],
    ])
  })

  it('counts as returning when they come back', async () => {
    jobs(
      job('2026-12-18', 5000, { sale: 'counter' }),
      job('2026-12-08', 100, { sale: 'counter' }),
      job('2026-12-10', 300, { car: 'driver' })
    )
    const report = await computeRetention('org-1', RANGE)

    expect(report).toMatchObject({ returningCustomers: 1, totalActive: 2 })
    expect(report.topReturning[0]).toMatchObject({
      name: 'Buys parts',
      visitCount: 2,
      totalSpent: 5100,
      avgTimeBetweenVisits: 10,
    })
  })
})

it('counts a job that names both a customer and their vehicle once', async () => {
  jobs(job('2026-12-08', 100, { sale: 'driver', car: 'driver' }))
  const report = await computeCustomers('org-1', RANGE)
  expect(report.topCustomers).toEqual([
    { id: 'driver', name: 'Has a car', company: null, serviceCount: 1, totalSpent: 100 },
  ])
})

it('reads only this workshop, and only completed jobs when asked', async () => {
  jobs()
  await computeCustomers('org-1', RANGE, { completedOnly: true })
  expect(vi.mocked(db.customer.findMany).mock.calls[0][0]?.where).toEqual({
    organizationId: 'org-1',
  })
  expect(vi.mocked(db.serviceRecord.findMany).mock.calls[0][0]?.where).toMatchObject({
    organizationId: 'org-1',
    status: 'completed',
  })
})

describe('new and returning customers', () => {
  it('does not call a regular new because they came once in the period', async () => {
    regulars = ['driver']
    jobs(job('2026-12-08', 100, { sale: 'counter' }), job('2026-12-10', 300, { car: 'driver' }))
    const report = await computeRetention('org-1', RANGE)

    expect(report).toMatchObject({ returningCustomers: 1, newCustomers: 1, totalActive: 2 })
    // One visit in the period, so there is no time between visits to show.
    expect(report.topReturning).toEqual([
      expect.objectContaining({ name: 'Has a car', visitCount: 1, avgTimeBetweenVisits: null }),
    ])
    expect(report.avgTimeBetweenVisits).toBeNull()
  })
})
