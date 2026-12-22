import 'server-only'

import { db } from '@/lib/db'
import { WENT_OUT_WHERE } from './issuedInvoice'
import type { Prisma } from '@/generated/prisma/client'
import { importedCustomersWithInvoicesRefusal, vehicleWithInvoicesRefusal } from './cancelInvoice'

/**
 * Refuses deleting vehicles that carry an invoice that went out. A vehicle's
 * jobs go with it by cascade, and an invoice the customer holds keeps its
 * number: the vehicle is archived instead. A cancelled invoice went out too,
 * and is kept for the same reason.
 */
export async function assertNoInvoicesWentOut(
  organizationId: string,
  vehicleIds: string[]
): Promise<void> {
  if (vehicleIds.length === 0) return
  const rows = await db.serviceRecord.findMany({
    where: { organizationId, vehicleId: { in: vehicleIds }, AND: [WENT_OUT_WHERE] },
    select: { invoiceNumber: true },
    orderBy: { invoiceNumber: 'asc' },
    take: 50,
  })
  if (rows?.length) throw new Error(vehicleWithInvoicesRefusal(rows.map((r) => r.invoiceNumber)))
}

/**
 * Refuses undoing an import whose vehicles or customers have since had
 * invoices that went out: the undo deletes the vehicles, and their jobs with
 * them. The import's own jobs are history it brought in, settled already, and
 * going back on them is what an undo is for.
 */
export async function assertImportCanBeUndone(
  organizationId: string,
  importBatchId: string
): Promise<void> {
  const wentOut = (of: Prisma.ServiceRecordWhereInput) =>
    db.serviceRecord.findMany({
      where: {
        organizationId,
        ...of,
        AND: [
          { OR: [{ importBatchId: null }, { importBatchId: { not: importBatchId } }] },
          WENT_OUT_WHERE,
        ],
      },
      select: { invoiceNumber: true },
      orderBy: { invoiceNumber: 'asc' },
      take: 50,
    })
  const ofVehicles = await wentOut({ vehicle: { importBatchId } })
  if (ofVehicles.length) {
    throw new Error(vehicleWithInvoicesRefusal(ofVehicles.map((r) => r.invoiceNumber)))
  }
  const ofCustomers = await wentOut({ customer: { importBatchId } })
  if (ofCustomers.length) {
    throw new Error(importedCustomersWithInvoicesRefusal(ofCustomers.map((r) => r.invoiceNumber)))
  }
}
