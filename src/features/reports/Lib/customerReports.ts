import { db } from '@/lib/db'
import { type DateRange, workDateIn, workDateOf } from './reportDates'

/**
 * The customer and retention reports, shared by the reports screen and the
 * scheduled report emails so the two cannot count differently.
 *
 * A job belongs to the customer on it, else to its vehicle's owner. A counter
 * sale has no vehicle and names its customer directly, so going through the
 * vehicles alone leaves out everyone who only buys parts over the counter.
 */

export interface CustomerReportOptions {
  /** Only work orders marked completed; open ones are left out. */
  completedOnly?: boolean
}

interface Visit {
  date: Date
  amount: number
}

const countedStatus = (options: CustomerReportOptions) =>
  options.completedOnly ? 'completed' : { not: 'cancelled' }

/** Every customer, with their jobs in the window, oldest first. A cancelled job was never charged. */
async function customersWithVisits(
  organizationId: string,
  range: DateRange,
  options: CustomerReportOptions
) {
  const [customers, jobs] = await Promise.all([
    db.customer.findMany({
      where: { organizationId },
      select: { id: true, name: true, company: true },
    }),
    db.serviceRecord.findMany({
      where: {
        organizationId,
        AND: [workDateIn(range)],
        status: countedStatus(options),
      },
      select: {
        customerId: true,
        vehicle: { select: { customerId: true } },
        serviceDate: true,
        startDateTime: true,
        totalAmount: true,
        cost: true,
      },
    }),
  ])

  const visits = new Map<string, Visit[]>()
  for (const job of jobs) {
    const customerId = job.customerId ?? job.vehicle?.customerId
    if (!customerId) continue
    const visit = {
      date: workDateOf(job),
      amount: job.totalAmount > 0 ? job.totalAmount : job.cost,
    }
    const own = visits.get(customerId)
    if (own) own.push(visit)
    else visits.set(customerId, [visit])
  }

  return customers.map((c) => ({
    ...c,
    visits: (visits.get(c.id) ?? []).sort((a, b) => a.date.getTime() - b.date.getTime()),
  }))
}

const spent = (visits: Visit[]) => visits.reduce((sum, v) => sum + v.amount, 0)

export async function computeCustomers(
  organizationId: string,
  range: DateRange,
  options: CustomerReportOptions = {}
) {
  const customers = await customersWithVisits(organizationId, range, options)
  const ranked = customers
    .filter((c) => c.visits.length > 0)
    .map(({ visits, ...c }) => ({
      ...c,
      totalSpent: spent(visits),
      serviceCount: visits.length,
    }))
    .sort((a, b) => b.totalSpent - a.totalSpent)

  return {
    totalCustomers: customers.length,
    activeCustomers: ranked.length,
    topCustomers: ranked.slice(0, 20),
  }
}

/** Which of these customers had been in before the window opened. */
async function cameBefore(
  organizationId: string,
  customerIds: string[],
  before: Date,
  options: CustomerReportOptions
): Promise<Set<string>> {
  if (customerIds.length === 0) return new Set()
  const earlier = { AND: [workDateIn({ lt: before })], status: countedStatus(options) }
  const known = await db.customer.findMany({
    where: {
      organizationId,
      id: { in: customerIds },
      OR: [
        { serviceRecords: { some: earlier } },
        { vehicles: { some: { serviceRecords: { some: { customerId: null, ...earlier } } } } },
      ],
    },
    select: { id: true },
  })
  return new Set(known.map((c) => c.id))
}

/**
 * New is a customer whose first visit ever is in the window and who came once.
 * Everyone else who came is returning: somebody known for years who was in
 * once this month is not a new customer.
 */
export async function computeRetention(
  organizationId: string,
  range: DateRange,
  options: CustomerReportOptions = {}
) {
  const customers = await customersWithVisits(organizationId, range, options)
  const active = customers.filter((c) => c.visits.length > 0)
  const known = await cameBefore(
    organizationId,
    active.map((c) => c.id),
    range.gte,
    options
  )
  const gaps: number[] = []

  const returning = active
    .filter((c) => c.visits.length > 1 || known.has(c.id))
    .map(({ visits, ...c }) => {
      const first = visits[0].date.getTime()
      const last = visits[visits.length - 1].date.getTime()
      // One visit in the window has no time between visits to average.
      const gap =
        visits.length > 1 ? (last - first) / (visits.length - 1) / (1000 * 60 * 60 * 24) : null
      if (gap !== null) gaps.push(gap)
      return {
        ...c,
        visitCount: visits.length,
        totalSpent: spent(visits),
        avgTimeBetweenVisits: gap === null ? null : Math.round(gap),
      }
    })
    .sort((a, b) => b.visitCount - a.visitCount)

  return {
    returningCustomers: returning.length,
    newCustomers: active.length - returning.length,
    totalActive: active.length,
    avgTimeBetweenVisits:
      gaps.length > 0 ? Math.round(gaps.reduce((s, v) => s + v, 0) / gaps.length) : null,
    topReturning: returning.slice(0, 20),
  }
}
