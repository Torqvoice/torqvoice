import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { db, type TxClient } from '@/lib/db'

/**
 * Whose inspection it is, once its vehicle has been given a new owner.
 *
 * An inspection has no customer of its own, unlike a job: it is found through
 * its vehicle. So when a vehicle changes hands, the inspections already done
 * are written down here with the customer they were done for, one setting row
 * per vehicle holding `{ [inspectionId]: customerId }`. The previous owner
 * keeps them in the portal, the new owner never sees them, and the report
 * keeps the name it was made out to. An inspection that is not listed belongs
 * to whoever owns the vehicle.
 */
const KEPT_PREFIX = 'vehicle.keptInspections.'

const keyOf = (vehicleId: string) => `${KEPT_PREFIX}${vehicleId}`

function parseKept(value: string | null | undefined): Record<string, string> {
  if (!value) return {}
  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(
      Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string')
    )
  } catch {
    return {}
  }
}

/**
 * Leaves a vehicle's finished and shared inspections with the owner it is
 * leaving. One still being done, that the customer has seen nothing of, goes
 * with the vehicle. Those an earlier owner kept are left as they are.
 */
export async function keepInspectionsWithOwner(
  tx: TxClient,
  ids: { organizationId: string; userId: string; vehicleId: string; ownerId: string }
): Promise<void> {
  const { organizationId, userId, vehicleId, ownerId } = ids
  const done = await tx.inspection.findMany({
    where: {
      organizationId,
      vehicleId,
      OR: [
        { status: 'completed' },
        { completedAt: { not: null } },
        { publicToken: { not: null } },
        { statusReports: { some: { sentAt: { not: null } } } },
      ],
    },
    select: { id: true },
  })
  if (done.length === 0) return
  const where = { organizationId_key: { organizationId, key: keyOf(vehicleId) } }
  const row = await tx.appSetting.findUnique({ where, select: { value: true } })
  const kept = parseKept(row?.value)
  for (const { id } of done) kept[id] ??= ownerId
  const value = JSON.stringify(kept)
  await tx.appSetting.upsert({
    where,
    create: { organizationId, userId, key: keyOf(vehicleId), value },
    update: { value },
  })
}

/** The customer an earlier owner's inspection stayed with; null for one that follows its vehicle. */
export async function keptInspectionOwner(
  organizationId: string,
  inspectionId: string,
  vehicleId: string
): Promise<string | null> {
  const row = await db.appSetting.findUnique({
    where: { organizationId_key: { organizationId, key: keyOf(vehicleId) } },
    select: { value: true },
  })
  return parseKept(row?.value)[inspectionId] ?? null
}

/**
 * The customer an inspection is for: the one it stayed with when its vehicle
 * changed hands, else `current`, the vehicle's owner now. One who has been
 * deleted since is nobody, never the new owner. `select` is what `current`
 * was read with.
 */
export async function inspectionCustomer<C>(
  organizationId: string,
  inspection: { id: string; vehicleId: string },
  current: C | null,
  select: Prisma.CustomerSelect
): Promise<C | null> {
  const keptBy = await keptInspectionOwner(organizationId, inspection.id, inspection.vehicleId)
  if (!keptBy) return current
  const customer = await db.customer.findFirst({
    where: { id: keptBy, organizationId },
    // Typed as the least it reads; what comes back is what `current` holds.
    select: select as { id: true },
  })
  return customer as C | null
}

/**
 * The inspections that are a customer's, as a query: those of the vehicles
 * they own, without the ones an earlier owner kept, and the ones they kept
 * themselves from a vehicle that has a new owner since.
 */
export async function inspectionsOfCustomer(
  organizationId: string,
  customerId: string
): Promise<Prisma.InspectionWhereInput> {
  const owned = await db.vehicle.findMany({
    where: { organizationId, customerId },
    select: { id: true },
  })
  const rows = await db.appSetting.findMany({
    where: {
      organizationId,
      OR: [
        { key: { in: owned.map((vehicle) => keyOf(vehicle.id)) } },
        { key: { startsWith: KEPT_PREFIX }, value: { contains: customerId } },
      ],
    },
    select: { value: true },
  })
  const theirs: string[] = []
  const others: string[] = []
  for (const row of rows) {
    for (const [inspectionId, keptBy] of Object.entries(parseKept(row.value))) {
      ;(keptBy === customerId ? theirs : others).push(inspectionId)
    }
  }
  return {
    organizationId,
    OR: [{ id: { in: theirs } }, { id: { notIn: others }, vehicle: { customerId } }],
  }
}
