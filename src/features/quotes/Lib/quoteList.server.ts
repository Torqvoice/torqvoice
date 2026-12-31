import { isCustomerReferenceEnabled } from '@/features/customer-reference/Lib/referenceSetting'
import { ATTENTION_STATUSES } from '@/features/quotes/Lib/quoteStatus'
import { typedVehicleMatch } from '@/features/quotes/Lib/typedVehicle'
import { searchYear } from '@/features/vehicles/Lib/searchYear'
import { searchWordsOf } from '@/features/vehicles/Lib/typeKey'
import type { Prisma } from '@/generated/prisma/client'
import { keysetColumn, type KeysetPart } from '@/lib/keyset'
import {
  everyWord,
  idMatch,
  quotesByTypedPlate,
  type SpacingHits,
  vehiclesByPlate,
} from '@/lib/plate-phone-search.server'

/**
 * The quote list's query, in one place: the page's first batch and every
 * batch loaded while scrolling are built here, so the rows that arrive later
 * are always the same list the page started.
 */

/** Rows per batch: the page's first paint and each batch after it. */
export const QUOTE_BATCH_SIZE = 50

export type QuoteListFilters = {
  search?: string
  status?: string
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
}

export async function quoteListWhere(organizationId: string, params: QuoteListFilters) {
  const where: any = { organizationId }

  if (params.status === 'attention') {
    where.status = { in: ATTENTION_STATUSES }
  } else if (params.status && params.status !== 'all') {
    where.status = params.status
  }

  // The customer's reference / PO, for a workshop that uses the field.
  const referenceOn = await isCustomerReferenceEnabled(organizationId)
  if (params.search) {
    const [saved, typed] = await Promise.all([
      vehiclesByPlate(organizationId, params.search),
      quotesByTypedPlate(organizationId, params.search),
    ])
    where.OR = [
      { title: { contains: params.search, mode: 'insensitive' } },
      { quoteNumber: { contains: params.search, mode: 'insensitive' } },
      { customer: { name: { contains: params.search, mode: 'insensitive' } } },
      ...vehicleSearch(params.search, saved, typed),
      ...(referenceOn
        ? [{ customerReference: { contains: params.search, mode: 'insensitive' } }]
        : []),
    ]
  }

  return { where, referenceOn }
}

/**
 * A search for the vehicle the quote is for, saved or typed on it: every word
 * somewhere on it, so "2017 ford focus" finds it as the column shows it.
 */
function vehicleSearch(
  search: string,
  saved: SpacingHits,
  typed: SpacingHits
): Prisma.QuoteWhereInput[] {
  const words = searchWordsOf(search).filter(Boolean)
  if (words.length === 0) return []
  const savedMatch = (word: string) => {
    const has = { contains: word, mode: 'insensitive' as const }
    const year = searchYear(word)
    return [
      { make: has },
      { model: has },
      { licensePlate: has },
      { vin: has },
      ...idMatch(saved.byWord[word]),
      ...(year !== null ? [{ year }] : []),
    ]
  }
  return [
    { vehicle: everyWord<Prisma.VehicleWhereInput>(words, savedMatch, idMatch(saved.whole)) },
    everyWord<Prisma.QuoteWhereInput>(
      words,
      (word) => [...typedVehicleMatch(word), ...idMatch(typed.byWord[word])],
      idMatch(typed.whole)
    ),
  ]
}

/**
 * What the list is sorted by, column by column. The id breaks the last tie
 * (lib/keyset.ts adds it).
 */
export function quoteListSort(sortBy?: string, sortOrder?: 'asc' | 'desc'): KeysetPart[] {
  const dir = sortOrder || 'desc'
  switch (sortBy) {
    case 'quoteNumber':
      return [keysetColumn(['quoteNumber'], dir, 'string', { nullable: true, nulls: 'last' })]
    case 'title':
      return [keysetColumn(['title'], dir, 'string')]
    case 'customer':
      return [keysetColumn(['customer', 'name'], dir, 'string')]
    case 'status':
      return [keysetColumn(['status'], dir, 'string')]
    case 'totalAmount':
      return [keysetColumn(['totalAmount'], dir, 'number')]
    case 'createdAt':
      return [keysetColumn(['createdAt'], dir, 'date')]
    default:
      return [keysetColumn(['createdAt'], 'desc', 'date')]
  }
}

// Sorting by vehicle is not here: the name is on one of two tables, and
// vehicleSortedBatch (quoteVehicleSort.server.ts) reads it from either.

export const quoteListInclude = {
  customer: { select: { id: true, name: true } },
  vehicle: {
    select: { id: true, make: true, model: true, year: true, licensePlate: true },
  },
} as const
