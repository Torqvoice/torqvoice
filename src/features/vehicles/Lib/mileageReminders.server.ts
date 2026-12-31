import 'server-only'
import { db } from '@/lib/db'
import { Prisma } from '@/generated/prisma/client'

/**
 * Open reminders whose vehicle has reached the mileage they are set for.
 *
 * Prisma cannot compare a reminder's column with its vehicle's, so the ids
 * are found in SQL and the caller filters on them. Without an organization it
 * looks across every workshop, for the scan that sends the alerts.
 */
export async function mileageReachedReminderIds({
  organizationId,
  toNotify = false,
  take = 500,
}: {
  organizationId?: string
  /**
   * Only the ones that asked for an alert and have not had it yet. A vehicle
   * put in the archive is not driven to the workshop, so it alerts nobody.
   */
  toNotify?: boolean
  take?: number
}): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT r."id"
    FROM "public"."reminders" r
    JOIN "public"."vehicles" v ON v."id" = r."vehicleId"
    WHERE r."isCompleted" = false
      AND r."dueMileage" > 0
      AND v."mileage" >= r."dueMileage"
      ${organizationId ? Prisma.sql`AND r."organizationId" = ${organizationId}` : Prisma.empty}
      ${
        toNotify
          ? Prisma.sql`AND r."notifiedAt" IS NULL AND (r."notifyInApp" OR r."notifyEmail") AND v."isArchived" = false`
          : Prisma.empty
      }
    ORDER BY r."createdAt" DESC, r."id"
    LIMIT ${take}
  `)
  return rows.map((row) => row.id)
}
