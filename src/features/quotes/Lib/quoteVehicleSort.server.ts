import 'server-only'

import { Prisma } from '@/generated/prisma/client'
import { db } from '@/lib/db'
import type { Cursor } from '@/lib/keyset'
import { typedVehicleOf } from './typedVehicle'

/**
 * The quote list in vehicle order: make, model, year, so identical models
 * group together, whether the vehicle is saved or typed on the quote. A quote
 * with no vehicle goes last ascending and first descending, as everywhere else
 * the database is left to place them.
 *
 * The name is in one of two tables, which Prisma's orderBy cannot say. So each
 * kind is read in its own order with the list's own filters, no more of it
 * than a batch, and the database puts those few rows in one order: names are
 * only ever compared by it, under one collation, never here.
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
  const at = cursor ? { ...readCursor(cursor), id: cursor.id } : null
  const read = async (
    conditions: Prisma.QuoteWhereInput[],
    orderBy: Prisma.QuoteOrderByWithRelationInput[]
  ) =>
    (
      await db.quote.findMany({
        where: { AND: [where, ...conditions] },
        orderBy: [...orderBy, { id: 'asc' }],
        select: { id: true },
        take,
      })
    ).map((quote) => quote.id)

  const without = (conditions: Prisma.QuoteWhereInput[] = []) =>
    read([{ vehicleId: null, typedVehicleMake: null, typedVehicleModel: null }, ...conditions], [])
  const named = async () => {
    const after = at && !at.none ? at : null
    const nulls = dir === 'asc' ? ('first' as const) : ('last' as const)
    const [saved, typed] = await Promise.all([
      read(
        [{ vehicleId: { not: null } }, ...(after ? [savedAfter(after, dir)] : [])],
        [{ vehicle: { make: dir } }, { vehicle: { model: dir } }, { vehicle: { year: dir } }]
      ),
      read(
        [
          {
            vehicleId: null,
            OR: [{ typedVehicleMake: { not: null } }, { typedVehicleModel: { not: null } }],
          },
          ...(after ? [typedAfter(after, dir)] : []),
        ],
        // What is missing sorts as nothing at all, before any name.
        [
          { typedVehicleMake: { sort: dir, nulls } },
          { typedVehicleModel: { sort: dir, nulls } },
          { typedVehicleYear: { sort: dir, nulls } },
        ]
      ),
    ])
    return inOrder(organizationId, [...saved, ...typed], dir, take)
  }

  if (at?.none) {
    const rest = await without([{ id: { gt: at.id } }])
    if (dir === 'asc' || rest.length >= take) return rest
    return [...rest, ...(await named())].slice(0, take)
  }
  if (dir === 'desc' && !at) {
    const first = await without()
    if (first.length >= take) return first
    return [...first, ...(await named())].slice(0, take)
  }
  const first = await named()
  if (dir === 'desc' || first.length >= take) return first
  return [...first, ...(await without())].slice(0, take)
}

/** At most two batches of rows, put in one order by the database itself. */
async function inOrder(
  organizationId: string,
  ids: string[],
  dir: 'asc' | 'desc',
  take: number
): Promise<string[]> {
  if (ids.length === 0) return []
  const direction = dir === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT q.id
    FROM "public"."quotes" q
    LEFT JOIN "public"."vehicles" v ON v.id = q."vehicleId"
    WHERE q."organizationId" = ${organizationId} AND q.id = ANY(${ids})
    ORDER BY
      CASE WHEN v.id IS NULL THEN coalesce(q."typedVehicleMake", '') ELSE v.make END ${direction},
      CASE WHEN v.id IS NULL THEN coalesce(q."typedVehicleModel", '') ELSE v.model END ${direction},
      CASE WHEN v.id IS NULL THEN coalesce(q."typedVehicleYear", 0) ELSE v.year END ${direction},
      q.id ASC
    LIMIT ${take}
  `)
  return rows.map((row) => row.id)
}

type At = { none: boolean; make: string; model: string; year: number; id: string }

/** Saved vehicles past the cursor, whichever kind of row the cursor was on. */
function savedAfter(at: At, dir: 'asc' | 'desc'): Prisma.QuoteWhereInput {
  const past = dir === 'asc' ? 'gt' : 'lt'
  const { make, model, year } = at
  return {
    OR: [
      { vehicle: { make: { [past]: make } } },
      { vehicle: { make, model: { [past]: model } } },
      { vehicle: { make, model, year: { [past]: year } } },
      { vehicle: { make, model, year }, id: { gt: at.id } },
    ],
  }
}

/** Typed vehicles past the cursor, where what is missing counts as empty. */
function typedAfter(at: At, dir: 'asc' | 'desc'): Prisma.QuoteWhereInput {
  type Column = 'typedVehicleMake' | 'typedVehicleModel' | 'typedVehicleYear'
  const same = (column: Column, value: string | number): Prisma.QuoteWhereInput =>
    value ? { [column]: value } : { [column]: null }
  /** Null when nothing can be past it: nothing comes before empty. */
  const past = (column: Column, value: string | number): Prisma.QuoteWhereInput | null => {
    if (dir === 'asc') return value ? { [column]: { gt: value } } : { [column]: { not: null } }
    return value ? { OR: [{ [column]: null }, { [column]: { lt: value } }] } : null
  }
  const columns: [Column, string | number][] = [
    ['typedVehicleMake', at.make],
    ['typedVehicleModel', at.model],
    ['typedVehicleYear', at.year],
  ]
  const branches: Prisma.QuoteWhereInput[] = []
  for (let i = 0; i <= columns.length; i++) {
    const further = i === columns.length ? { id: { gt: at.id } } : past(...columns[i])
    if (!further) continue
    branches.push({
      AND: [...columns.slice(0, i).map(([column, value]) => same(column, value)), further],
    })
  }
  return { OR: branches }
}

/**
 * A cursor's make, model and year. The same three the list has always put in
 * one, so a list open in a tab from before carries on where it was.
 */
function readCursor(cursor: Cursor): Omit<At, 'id'> {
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
  return {
    none: make === null,
    make: (make as string | null) ?? '',
    model: (model as string | null) ?? '',
    year: (year as number | null) ?? 0,
  }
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
