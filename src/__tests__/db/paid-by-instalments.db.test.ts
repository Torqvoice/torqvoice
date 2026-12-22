/**
 * Invoices paid by instalments, on a real PostgreSQL (`npm run test:db` with
 * E2E_DATABASE_URL set).
 *
 * The billing list, its tabs and its cards decide paid, partial and unpaid in
 * SQL, where payments add up as binary numbers: 90.09 + 210.20 lands a hair
 * under 300.29. Mocks of the database cannot show that.
 *
 * It makes one person and one workshop of its own and removes them again; it
 * empties nothing.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const url = process.env.E2E_DATABASE_URL ?? ''
const databaseName = url.split('/').pop()?.split('?')[0]?.toLowerCase() ?? ''
if (url && !/test|e2e/.test(databaseName)) {
  throw new Error(
    `Refusing to use database "${databaseName}": its name must say test or e2e, like the rest of this suite.`
  )
}

// Set before the app's modules load, so the client connects to the test database.
process.env.DATABASE_URL = url

const session = vi.hoisted(() => ({ userId: '', organizationId: '' }))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: async () => ({ user: { id: session.userId }, session: {} }),
  getCachedMembership: async () => ({ organizationId: session.organizationId, role: 'owner' }),
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))

const stamp = randomUUID().slice(0, 8)
const NOV = new Date('2026-11-10T10:00:00Z')
const DEC = new Date('2026-12-10T10:00:00Z')

let db: typeof import('@/lib/db')['db']
let getBillingRows: typeof import('@/features/billing/Actions/getBillingRows')['getBillingRows']
let getBillingHistory: typeof import('@/features/billing/Actions/billingActions')['getBillingHistory']
let computeRevenue: typeof import('@/features/reports/Lib/financialReports')['computeRevenue']
let userId = ''
let organizationId = ''

const JOBS = [
  { title: 'covered', payments: [90.09, 210.2], status: 'paid' },
  { title: 'a cent short', payments: [90.09, 210.19], status: 'partial' },
  // Charged as 187.38, from before totals were stored to the cent.
  { title: 'half a cent over', total: 187.375, payments: [187.37], status: 'partial' },
  { title: 'handed back', payments: [0.1, 0.2, -0.3], status: 'unpaid' },
  { title: 'nothing yet', payments: [], status: 'unpaid' },
]

const titlesOf = (status: string) => JOBS.filter((j) => j.status === status).map((j) => j.title)

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ getBillingRows } = await import('@/features/billing/Actions/getBillingRows'))
  ;({ getBillingHistory } = await import('@/features/billing/Actions/billingActions'))
  ;({ computeRevenue } = await import('@/features/reports/Lib/financialReports'))
  const user = await db.user.create({
    data: { name: `Instalments ${stamp}`, email: `instalments-${stamp}@example.com` },
  })
  userId = user.id
  organizationId = (await db.organization.create({ data: { name: `Instalments ${stamp}` } })).id
  Object.assign(session, { userId, organizationId })
  for (const job of JOBS) {
    await db.serviceRecord.create({
      data: {
        organizationId,
        title: job.title,
        serviceDate: NOV,
        invoiceDate: NOV,
        totalAmount: job.total ?? 300.29,
        payments: { create: job.payments.map((amount) => ({ amount, date: NOV })) },
      },
    })
  }
})

afterAll(async () => {
  // The jobs and their payments go with the workshop.
  if (organizationId) await db.organization.deleteMany({ where: { id: organizationId } })
  if (userId) await db.user.delete({ where: { id: userId } })
  await db.$disconnect()
})

describe('invoices paid by instalments, on PostgreSQL', () => {
  it.each([
    'paid',
    'partial',
    'unpaid',
  ])('lists the %s ones under their own tab', async (status) => {
    const rows = await getBillingRows({ status })
    expect(rows.data?.rows.map((r) => r.title).sort()).toEqual(titlesOf(status).sort())
    expect(rows.data?.rows.every((r) => r.status === status)).toBe(true)

    // The page before the list loaded while scrolling, still asked by old tabs.
    const history = await getBillingHistory({ status })
    expect(history.data?.records.map((r) => r.title).sort()).toEqual(titlesOf(status).sort())
    expect(history.data?.total).toBe(titlesOf(status).length)
    expect(history.data?.records.every((r) => r.status === status)).toBe(true)
  })

  it('groups them by the same status', async () => {
    const rows = await getBillingRows({ groupBy: 'status' })
    expect(rows.data?.rows.map((r) => r.status)).toEqual([
      'unpaid',
      'unpaid',
      'partial',
      'partial',
      'paid',
    ])
    expect(rows.data?.rows.at(-1)).toMatchObject({ title: 'covered', totalPaid: 300.29 })
  })

  it('counts them the same way on the cards', async () => {
    const rows = await getBillingRows({})
    expect(rows.data?.summary).toMatchObject({ paidCount: 1, partialCount: 2, unpaidCount: 2 })
  })

  it('books nothing for a mark as paid on an invoice already covered', async () => {
    await db.serviceRecord.updateMany({
      where: { organizationId, title: 'covered' },
      data: { manuallyPaid: true, manuallyPaidAt: DEC },
    })
    const december = await computeRevenue(
      organizationId,
      { gte: new Date('2026-12-01T00:00:00Z'), lt: new Date('2027-01-01T00:00:00Z') },
      'UTC'
    )
    expect(december.monthly).toEqual([])
    expect(december.summary.totalCollected).toBe(0)
  })
})
