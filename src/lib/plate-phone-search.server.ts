import 'server-only'
import { Prisma } from '@/generated/prisma/client'
import { db } from '@/lib/db'

/**
 * Finding a plate or a phone number however its spaces were typed.
 *
 * A car saved as "HU 12345" has to turn up for "HU12345" and "HU-12345", and
 * a customer saved as "+47 900 11 221" for "90011221". Prisma's `contains`
 * compares the text as it stands, so the ids are looked up here with the
 * spaces, dots and dashes left out on both sides, and each search adds them to
 * what it already matches.
 *
 * Only text that could be a plate or a phone number is looked up: a search for
 * a name or a make costs nothing extra.
 */

/**
 * The most records one lookup hands back, the ones touched last first. A whole
 * plate or number finds a handful, so this only stops a very short one from
 * naming half a big workshop's records; those still match as typed.
 */
const LOOKUP_LIMIT = 1000

/** Words of one search looked up on their own. Nobody types nine plates. */
const LOOKUP_WORDS = 8

export interface SpacingHits {
  /** Records everything typed names, read as one: "HU 123 45". */
  whole: string[]
  /** Records one word of it names: the "HU-12345" in "volvo HU-12345". */
  byWord: Readonly<Record<string, string[]>>
}

export const NO_SPACING_HITS: SpacingHits = { whole: [], byWord: {} }

/** A plate without its spaces, dots and dashes, or null for text that cannot be one. */
export function plateKey(text: string): string | null {
  const key = text.replace(/[\s.\-]+/g, '').toUpperCase()
  // A digit in it, which a make or a customer's name does not have.
  return /^[\p{L}\p{N}]{3,15}$/u.test(key) && /\p{N}/u.test(key) ? key : null
}

/** The digits of a phone number, or null for text that cannot be one. */
export function phoneKey(text: string): string | null {
  if (!/^[\d\s+()./\-]+$/.test(text)) return null
  const digits = text.replace(/\D/g, '')
  return digits.length >= 4 && digits.length <= 20 ? digits : null
}

/** A plate column as `plateKey` reads it. */
export function compactPlateSql(column: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`upper(regexp_replace(${column}, '[[:space:].-]+', '', 'g'))`
}

async function lookUp(
  search: string | undefined,
  keyOf: (text: string) => string | null,
  rows: (patterns: string[]) => Promise<{ id: string; key: string }[]>
): Promise<SpacingHits> {
  const text = search?.trim()
  if (!text) return NO_SPACING_HITS
  const whole = keyOf(text)
  const words = [...new Set(text.split(/\s+/))]
    .map((word) => ({ word, key: keyOf(word) }))
    .filter((entry): entry is { word: string; key: string } => entry.key !== null)
    .slice(0, LOOKUP_WORDS)
  const keys = [...new Set([...(whole ? [whole] : []), ...words.map((entry) => entry.key)])]
  if (keys.length === 0) return NO_SPACING_HITS

  // Keys are letters and digits only, so none of them holds a LIKE wildcard.
  const found = await rows(keys.map((key) => `%${key}%`))
  const idsFor = (key: string) => found.filter((row) => row.key.includes(key)).map((row) => row.id)
  return {
    whole: whole ? idsFor(whole) : [],
    byWord: Object.fromEntries(words.map(({ word, key }) => [word, idsFor(key)])),
  }
}

/** The workshop's vehicles whose plate the search names, whatever the spacing. */
export function vehiclesByPlate(organizationId: string, search?: string): Promise<SpacingHits> {
  return lookUp(
    search,
    plateKey,
    (patterns) => db.$queryRaw<{ id: string; key: string }[]>`
      SELECT p."id", p."key"
      FROM (
        SELECT v."id", v."updatedAt", ${compactPlateSql(Prisma.sql`v."licensePlate"`)} AS "key"
        FROM "public"."vehicles" v
        WHERE v."organizationId" = ${organizationId} AND v."licensePlate" IS NOT NULL
      ) p
      WHERE p."key" LIKE ANY(${patterns}::text[])
      ORDER BY p."updatedAt" DESC, p."id"
      LIMIT ${LOOKUP_LIMIT}
    `
  )
}

/** The workshop's quotes with a vehicle typed on them whose plate the search names. */
export function quotesByTypedPlate(organizationId: string, search?: string): Promise<SpacingHits> {
  return lookUp(
    search,
    plateKey,
    (patterns) => db.$queryRaw<{ id: string; key: string }[]>`
      SELECT p."id", p."key"
      FROM (
        SELECT q."id", q."updatedAt", ${compactPlateSql(Prisma.sql`q."typedVehiclePlate"`)} AS "key"
        FROM "public"."quotes" q
        WHERE q."organizationId" = ${organizationId} AND q."typedVehiclePlate" IS NOT NULL
      ) p
      WHERE p."key" LIKE ANY(${patterns}::text[])
      ORDER BY p."updatedAt" DESC, p."id"
      LIMIT ${LOOKUP_LIMIT}
    `
  )
}

/** The workshop's customers whose phone number the search names, whatever the spacing. */
export function customersByPhone(organizationId: string, search?: string): Promise<SpacingHits> {
  return lookUp(
    search,
    phoneKey,
    (patterns) => db.$queryRaw<{ id: string; key: string }[]>`
      SELECT p."id", p."key"
      FROM (
        SELECT c."id", c."updatedAt", regexp_replace(c."phone", '[^0-9]', '', 'g') AS "key"
        FROM "public"."customers" c
        WHERE c."organizationId" = ${organizationId} AND c."phone" IS NOT NULL
      ) p
      WHERE p."key" LIKE ANY(${patterns}::text[])
      ORDER BY p."updatedAt" DESC, p."id"
      LIMIT ${LOOKUP_LIMIT}
    `
  )
}

/** Ids as a condition for an `OR`; none adds nothing. */
export function idMatch(ids: string[] | undefined): { id: { in: string[] } }[] {
  return ids && ids.length > 0 ? [{ id: { in: ids } }] : []
}

/** `idMatch` in SQL, over an id column. */
export function idMatchSql(column: Prisma.Sql, ids: string[] | undefined): Prisma.Sql[] {
  return ids && ids.length > 0 ? [Prisma.sql`${column} = ANY(${ids}::text[])`] : []
}

/**
 * A search in which every word matches something, or in which everything
 * typed is one plate or number (`whole`). A single word is its own whole.
 */
export function everyWord<T>(words: string[], match: (word: string) => T[], whole: T[] = []) {
  const each = { AND: words.map((word) => ({ OR: match(word) })) }
  return words.length > 1 && whole.length > 0 ? { OR: [each, ...whole] } : each
}
