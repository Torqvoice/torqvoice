import 'server-only'

import { Prisma } from '@/generated/prisma/client'
import type { TxClient } from '@/lib/db'

/**
 * Holds what is about to be deleted, and every job hanging on it, until the
 * delete is done. Called first in the delete's transaction, so that what is
 * read after it (did an invoice go out, which parts were used) still stands
 * when the rows go: a job issued, paid or given a part right now lands before
 * this returns, or finds the job gone and is refused.
 *
 * The customers and vehicles first, which stops a job from being added or
 * moved to them, then the jobs.
 */
export async function holdForDelete(
  tx: TxClient,
  organizationId: string,
  doomed: {
    vehicles: Prisma.VehicleWhereInput
    customers?: Prisma.CustomerWhereInput
    /** Jobs to hold besides those of the vehicles and customers. */
    jobs?: Prisma.ServiceRecordWhereInput
  }
): Promise<void> {
  const { vehicles, customers, jobs } = doomed
  const id = { id: true } as const

  if (customers) {
    const where = { AND: [customers], organizationId }
    await lock(tx, 'customers', await tx.customer.findMany({ where, select: id }))
  }
  await lock(
    tx,
    'vehicles',
    await tx.vehicle.findMany({ where: { AND: [vehicles], organizationId }, select: id })
  )
  const OR = [
    { vehicle: vehicles },
    ...(customers ? [{ customer: customers }] : []),
    ...(jobs ? [jobs] : []),
  ]
  await lock(
    tx,
    'service_records',
    await tx.serviceRecord.findMany({ where: { OR, organizationId }, select: id })
  )
}

async function lock(
  tx: TxClient,
  table: 'customers' | 'vehicles' | 'service_records',
  rows: { id: string }[]
): Promise<void> {
  if (rows.length === 0) return
  const ids = rows.map((row) => row.id)
  // In one order, so two deletes at once wait for each other and not in a ring.
  await tx.$queryRaw`
    SELECT 1 FROM "public".${Prisma.raw(`"${table}"`)}
    WHERE "id" = ANY(${ids}::text[]) ORDER BY "id" FOR UPDATE`
}
