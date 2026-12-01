import 'server-only'

import { Prisma } from '@/generated/prisma/client'
import { db } from '@/lib/db'
import type { Cursor } from '@/lib/keyset'
import { typedVehicleOf } from './typedVehicle'

/**
 * The quote list in vehicle order. A quote's vehicle is a row of its own or
 * typed on the quote, so the name to sort by is in one of two tables, which
 * Prisma's orderBy cannot say: the order is asked for in SQL, over the quotes
 * the list's own filters found.
 *
 * Make, model, year, so identical models group together, whichever of the two
 * they are. A quote with no vehicle goes last ascending and first descending,
 * as everywhere else the database is left to place them.
 */
export async function quoteIdsByVehicle({
  organizationId,
  where,
  dir,
  cursor,
  take,
}: {
  organizationId: string
  where: Prisma.QuoteWhereInput
  dir: 'asc' | 'desc'
  cursor: Cursor | null | undefined
  take: number
}): Promise<string[]> {
  const matched = await db.quote.findMany({ where, select: { id: true } })
  if (matched.length === 0) return []

  const direction = dir === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`
  const further = dir === 'asc' ? Prisma.sql`>` : Prisma.sql`<`
  // "None" is a key of its own in front, so the rest is never null and the
  // whole can be compared at once.
  const key = Prisma.sql`(s.none, s.make, s.model, s.year)`
  let after = Prisma.empty
  if (cursor) {
    const [make, model, year] = vehicleKey(cursor)
    const at = Prisma.sql`(${make === null}::boolean, ${make ?? ''}::text, ${model ?? ''}::text, ${year ?? 0}::integer)`
    after = Prisma.sql`WHERE ${key} ${further} ${at} OR (${key} = ${at} AND s.id > ${cursor.id})`
  }

  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT s.id FROM (
      SELECT q.id,
        (v.id IS NULL AND q."typedVehicleMake" IS NULL AND q."typedVehicleModel" IS NULL) AS none,
        CASE WHEN v.id IS NULL THEN coalesce(q."typedVehicleMake", '') ELSE v.make END AS make,
        CASE WHEN v.id IS NULL THEN coalesce(q."typedVehicleModel", '') ELSE v.model END AS model,
        CASE WHEN v.id IS NULL THEN coalesce(q."typedVehicleYear", 0) ELSE v.year END AS year
      FROM "public"."quotes" q
      LEFT JOIN "public"."vehicles" v ON v.id = q."vehicleId"
      WHERE q."organizationId" = ${organizationId}
        AND q.id = ANY(${matched.map((quote) => quote.id)})
    ) s
    ${after}
    ORDER BY s.none ${direction}, s.make ${direction}, s.model ${direction}, s.year ${direction}, s.id ASC
    LIMIT ${take}
  `)
  return rows.map((row) => row.id)
}

/**
 * A cursor's make, model and year. The same three the list has always put in
 * one, so a list open in a tab from before carries on where it was.
 */
function vehicleKey(cursor: Cursor): [string | null, string | null, number | null] {
  const [make, model, year] = cursor.v
  const text = (value: unknown) => value === null || typeof value === 'string'
  if (
    cursor.v.length !== 3 ||
    !text(make) ||
    !text(model) ||
    !(year === null || Number.isInteger(year))
  ) {
    throw new Error('Invalid cursor')
  }
  return [make as string | null, model as string | null, year as number | null]
}

/** Where the next batch starts: after this row. */
export function vehicleSortCursor(
  row: Parameters<typeof typedVehicleOf>[0] & {
    id: string
    vehicle: { make: string; model: string; year: number } | null
  }
): Cursor {
  const typed = typedVehicleOf(row)
  const key = row.vehicle
    ? [row.vehicle.make, row.vehicle.model, row.vehicle.year]
    : typed
      ? [typed.make ?? '', typed.model ?? '', typed.year ?? 0]
      : [null, null, null]
  return { v: key, id: row.id }
}
