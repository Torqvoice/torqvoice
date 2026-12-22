import type { Prisma } from '@/generated/prisma/client'
import type { TxClient } from '@/lib/db'
import { reconcileInventoryForParts } from './reconcileStock'

/**
 * Jobs about to go with something else (their vehicle, an import being
 * undone): the parts they took go back on the shelf, as when a job is deleted
 * by itself, with one entry per job in the stock history.
 *
 * Called in the delete's transaction, before the delete: the part lines
 * cascade away with the job. The caller runs onInventoryChanged afterwards.
 */
export async function returnPartsOfDeletedJobs(
  tx: TxClient,
  organizationId: string,
  jobs: Prisma.ServiceRecordWhereInput,
  userId: string
): Promise<void> {
  const found = await tx.serviceRecord.findMany({
    where: { ...jobs, organizationId, partItems: { some: { inventoryPartId: { not: null } } } },
    select: { id: true },
  })
  if (found.length === 0) return
  // Held until the delete is done, and read again once held: of two deletes at
  // once the second waits here, finds the jobs gone and returns nothing.
  const held = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "public"."service_records"
    WHERE "id" = ANY(${found.map((job) => job.id)}::text[]) AND "organizationId" = ${organizationId}
    ORDER BY "id" FOR UPDATE`
  const records = await tx.serviceRecord.findMany({
    where: { id: { in: held.map((job) => job.id) }, organizationId },
    select: {
      invoiceNumber: true,
      title: true,
      partItems: { select: { inventoryPartId: true, quantity: true } },
    },
  })
  for (const record of records) {
    await reconcileInventoryForParts(tx, organizationId, record.partItems, [], {
      reason: 'service_record_deleted',
      userId,
      // No serviceRecordId: the job is deleted in this same transaction, so
      // the label is what says where the stock came back from.
      serviceRecordLabel: record.invoiceNumber || record.title,
    })
  }
}
