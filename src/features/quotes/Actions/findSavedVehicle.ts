'use server'

import { z } from 'zod'
import { plateMatchKey } from '@/features/vehicles/Lib/vehicleIdentifiers'
import { Prisma } from '@/generated/prisma/client'
import { db } from '@/lib/db'
import { SHORT_TEXT_MAX_LENGTH } from '@/lib/input-limits'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'

const inputSchema = z.object({
  plate: z.string().max(SHORT_TEXT_MAX_LENGTH).nullish(),
  vin: z.string().max(SHORT_TEXT_MAX_LENGTH).nullish(),
  /** The quote's customer, whose own vehicle comes before somebody else's. */
  customerId: z.string().nullish(),
})

/** A vehicle the workshop already has that is the one on the quote. */
export interface SavedVehicleMatch {
  id: string
  year: number
  make: string
  model: string
  licensePlate: string | null
  customer: { id: string; name: string; laborRate?: number | null } | null
  matchedBy: 'vin' | 'plate'
  /** Its jobs so far, cancelled ones left out. */
  jobs: number
}

/**
 * The vehicle the workshop already has with the VIN typed on a quote, or
 * else with its plate, for the conversion to offer before it saves a second
 * record of one vehicle. It only reads: the person chooses.
 *
 * Plates compare as the vehicle form's own warning compares them, and VINs
 * without case or spaces. An archived vehicle is not offered, as it is not in
 * any vehicle picker. Of several, the quote's customer's own comes first and
 * then the one changed last.
 */
export async function findSavedVehicle(input: unknown) {
  return withAuth(
    async ({ organizationId }): Promise<SavedVehicleMatch | null> => {
      const { plate, vin, customerId } = inputSchema.parse(input)
      const plateKey = plateMatchKey(plate)
      const vinKey = plateMatchKey(vin)

      const firstWith = async (condition: Prisma.Sql) => {
        const [hit] = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT v.id
          FROM "public"."vehicles" v
          WHERE v."organizationId" = ${organizationId}
            AND v."isArchived" = false
            AND ${condition}
          ORDER BY (v."customerId" IS NOT DISTINCT FROM ${customerId ?? null}::text) DESC,
            v."updatedAt" DESC
          LIMIT 1
        `)
        return hit?.id ?? null
      }

      const byVin =
        vinKey.length >= 2
          ? await firstWith(
              Prisma.sql`upper(regexp_replace(v."vin", '[[:space:].-]+', '', 'g')) = ${vinKey}`
            )
          : null
      const id =
        byVin ??
        (plateKey.length >= 2
          ? await firstWith(
              Prisma.sql`upper(regexp_replace(v."licensePlate", '[[:space:].-]+', '', 'g')) = ${plateKey}`
            )
          : null)
      if (!id) return null

      const vehicle = await db.vehicle.findFirst({
        where: { id, organizationId },
        select: {
          id: true,
          year: true,
          make: true,
          model: true,
          licensePlate: true,
          customer: { select: { id: true, name: true, laborRate: true } },
          _count: {
            select: { serviceRecords: { where: { status: { not: 'cancelled' } } } },
          },
        },
      })
      if (!vehicle) return null
      const { _count, ...shown } = vehicle
      return { ...shown, matchedBy: byVin ? 'vin' : 'plate', jobs: _count.serviceRecords }
    },
    {
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.VEHICLES }],
    }
  )
}
