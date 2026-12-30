import 'server-only'

import { getTranslations } from 'next-intl/server'
import type { Prisma } from '@/generated/prisma/client'
import { keepInspectionsWithOwner } from '@/features/inspections/Lib/inspectionOwner.server'
import { WENT_OUT_WHERE } from '@/features/invoices/Lib/issuedInvoice'
import type { TxClient } from '@/lib/db'
import { vehicleName } from '@/lib/vehicle-name'

/**
 * A job that is the business of the customer it was done for, whoever owns
 * the vehicle later: finished or cancelled, invoiced, paid on, or one they
 * have already been shown something of. Anything else is work still to do,
 * and that goes with the vehicle.
 */
const SETTLED_WITH_CUSTOMER = {
  OR: [
    { status: { in: ['completed', 'cancelled'] } },
    WENT_OUT_WHERE,
    { publicToken: { not: null } },
    { eInvoices: { some: {} } },
    {
      statusReports: {
        some: { OR: [{ sentAt: { not: null } }, { status: { in: ['sent', 'viewed'] } }] },
      },
    },
  ],
} satisfies Prisma.ServiceRecordWhereInput

/** The same for a quote: anything past the workshop's own draft. */
const QUOTE_SETTLED_WITH_CUSTOMER = {
  OR: [{ status: { not: 'draft' } }, { sentAt: { not: null } }, { publicToken: { not: null } }],
} satisfies Prisma.QuoteWhereInput

/**
 * Leaves a vehicle's history with the owner it is leaving. Called in the same
 * transaction as every write that changes who owns a vehicle, before it.
 *
 * A job on a vehicle has no customer of its own and is found through the
 * vehicle's owner (recordCustomer), so a new owner would take over the old
 * one's jobs, invoices and what they owe. The old owner is written on them
 * first. Work still to do stays without, and follows the vehicle.
 *
 * A vehicle that had no owner has nobody to leave its history with. Giving
 * it back to an earlier owner changes nothing for the jobs already theirs.
 */
export async function keepHistoryWithOwner(
  tx: TxClient,
  change: {
    organizationId: string
    userId: string
    vehicleId: string
    /** Who owns the vehicle from now on; null when nobody does. */
    newOwnerId: string | null
  }
): Promise<void> {
  const { organizationId, userId, vehicleId, newOwnerId } = change
  // Under the vehicle's lock: two people changing the owner at once take
  // turns, and the second leaves the history with the first one's choice.
  const [vehicle] = await tx.$queryRaw<{ customerId: string | null }[]>`
    SELECT "customerId" FROM "public"."vehicles"
    WHERE "id" = ${vehicleId} AND "organizationId" = ${organizationId}
    FOR UPDATE
  `
  const ownerId = vehicle?.customerId ?? null
  if (!ownerId || ownerId === newOwnerId) return

  const ofVehicle = { organizationId, vehicleId }
  await tx.serviceRecord.updateMany({
    where: { ...ofVehicle, customerId: null, AND: [SETTLED_WITH_CUSTOMER] },
    data: { customerId: ownerId },
  })
  // An open job that names the old owner itself follows the vehicle too.
  await tx.serviceRecord.updateMany({
    where: { ...ofVehicle, customerId: ownerId, NOT: SETTLED_WITH_CUSTOMER },
    data: { customerId: null },
  })
  await tx.quote.updateMany({
    where: { ...ofVehicle, customerId: null, AND: [QUOTE_SETTLED_WITH_CUSTOMER] },
    data: { customerId: ownerId },
  })
  await keepInspectionsWithOwner(tx, { organizationId, userId, vehicleId, ownerId })
}

/**
 * Refuses deleting a customer who kept jobs from a vehicle that has a new
 * owner. The delete takes their name off those jobs, and a job without a
 * customer of its own is the vehicle owner's: the buyer would be handed the
 * seller's invoices after all.
 */
export async function assertHistoryStaysPrivate(
  tx: TxClient,
  organizationId: string,
  customerIds: string[]
): Promise<void> {
  if (customerIds.length === 0) return
  const job = await tx.serviceRecord.findFirst({
    where: {
      organizationId,
      customerId: { in: customerIds },
      vehicle: { customerId: { not: null, notIn: customerIds } },
    },
    select: {
      customer: { select: { name: true } },
      vehicle: { select: { year: true, make: true, model: true, licensePlate: true } },
    },
  })
  if (!job?.vehicle) return
  const t = await getTranslations('customers.list')
  throw new Error(
    t('deleteRefusedSoldVehicle', {
      name: job.customer?.name ?? '',
      vehicle: job.vehicle.licensePlate || vehicleName(job.vehicle),
    })
  )
}
