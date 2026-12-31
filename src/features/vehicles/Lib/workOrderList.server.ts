import { isCustomerReferenceEnabled } from '@/features/customer-reference/Lib/referenceSetting'
import { searchYear } from '@/features/vehicles/Lib/searchYear'
import { searchWordsOf, typeKeySearchTerms } from '@/features/vehicles/Lib/typeKey'
import { isTypeKeyEnabled } from '@/features/vehicles/Lib/typeKeySetting'
import { CANCELLED } from '@/features/work-order-statuses/Lib/stages'
import type { Prisma } from '@/generated/prisma/client'
import { keysetColumn, type KeysetPart } from '@/lib/keyset'
import {
  everyWord,
  idMatch,
  type SpacingHits,
  vehiclesByPlate,
} from '@/lib/plate-phone-search.server'
import { zonedDayKey } from '@/lib/timezone'
import { endOfWorkshopDay } from '@/lib/workshop-datetime'
import { workshopTimeZone } from '@/lib/workshop-timezone'

/**
 * The work order list's query, in one place: the page's first batch and every
 * batch loaded while scrolling are built here, so the rows that arrive later
 * are always the same list the page started.
 */

/** Rows per batch: the page's first paint and each batch after it. */
export const WORK_ORDER_BATCH_SIZE = 50

export type WorkOrderListFilters = {
  search?: string
  status?: string
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
  /** 'today': what the workshop owes a customer by the end of today. */
  due?: string
}

/**
 * What a search finds a job by: every word somewhere on it, so "hansen brake"
 * finds Hansen's brake job. The search box at the top finds jobs with this
 * too, since its "See all" opens this list on the same words.
 */
export function jobSearchWhere(
  search: string,
  options: { typeKeyOn: boolean; referenceOn: boolean; plates: SpacingHits }
): Prisma.ServiceRecordWhereInput {
  const plateMatch = (ids: string[] | undefined) => idMatch(ids).map((vehicle) => ({ vehicle }))
  return everyWord<Prisma.ServiceRecordWhereInput>(
    searchWordsOf(search),
    (word) => {
      const has = { contains: word, mode: 'insensitive' as const }
      const customer = { OR: [{ name: has }, { company: has }] }
      const year = searchYear(word)
      return [
        { title: has },
        { invoiceNumber: has },
        { techName: has },
        // The vehicle as the row names it: "2022 Toyota Tacoma", and its plate.
        { vehicle: { make: has } },
        { vehicle: { model: has } },
        ...(year !== null ? [{ vehicle: { year } }] : []),
        { vehicle: { licensePlate: has } },
        ...plateMatch(options.plates.byWord[word]),
        ...(options.typeKeyOn ? typeKeySearchTerms(word) : []).map((vehicle) => ({ vehicle })),
        { customer },
        // The vehicle's owner names a job only when it has no customer of its own.
        { customerId: null, vehicle: { customer } },
        // The customer's reference / PO, for a workshop that uses the field.
        ...(options.referenceOn ? [{ customerReference: has }] : []),
      ]
    },
    plateMatch(options.plates.whole)
  )
}

export async function workOrderListWhere(organizationId: string, params: WorkOrderListFilters) {
  const where: any = { organizationId }
  const referenceOn = await isCustomerReferenceEnabled(organizationId)

  // Promised to a customer for today or earlier, and not handed over.
  // Anything already late belongs to the same answer: it was due before
  // today and is still owed. "Today" is the workshop's own day, not the
  // server's, or a shop an hour ahead loses its evening.
  if (params.due === 'today') {
    const timeZone = await workshopTimeZone(organizationId)
    const endOfToday = endOfWorkshopDay(zonedDayKey(new Date(), timeZone), timeZone)
    if (endOfToday) {
      where.promisedAt = { not: null, lte: endOfToday }
      where.AND = [...(where.AND ?? []), { status: { notIn: ['completed', CANCELLED] } }]
    }
  }

  if (params.status === 'active') {
    // A cancelled job is not work still to do.
    where.status = { notIn: ['completed', CANCELLED] }
  } else if (params.status && params.status !== 'all') {
    where.status = params.status
  }

  if (params.search?.trim()) {
    const [typeKeyOn, plates] = await Promise.all([
      isTypeKeyEnabled(organizationId),
      vehiclesByPlate(organizationId, params.search),
    ])
    where.AND = [
      ...(where.AND ?? []),
      jobSearchWhere(params.search, { typeKeyOn, referenceOn, plates }),
    ]
  }

  return { where, referenceOn }
}

/**
 * What the list is sorted by, column by column. The id breaks the last tie
 * (lib/keyset.ts adds it).
 */
export function workOrderListSort(sortBy?: string, sortOrder?: 'asc' | 'desc'): KeysetPart[] {
  const dir = sortOrder || 'desc'
  switch (sortBy) {
    case 'invoiceNumber':
      return [keysetColumn(['invoiceNumber'], dir, 'string', { nullable: true })]
    case 'title':
      return [keysetColumn(['title'], dir, 'string')]
    case 'status':
      return [keysetColumn(['status'], dir, 'string')]
    case 'techName':
      return [keysetColumn(['techName'], dir, 'string', { nullable: true })]
    case 'totalAmount':
      return [keysetColumn(['totalAmount'], dir, 'number')]
    // What the customer was told. A job with no promise made sorts last
    // either way: it is not late, and it is not "soonest".
    case 'promisedAt':
      return [keysetColumn(['promisedAt'], dir, 'date', { nullable: true, nulls: 'last' })]
    // When the job itself was last saved, newest first by default.
    case 'updatedAt':
      return [keysetColumn(['updatedAt'], dir, 'date')]
    // Column shows "year make model"; sort make, model, year so identical
    // models group together. A counter sale has no vehicle.
    case 'vehicle':
      return [
        keysetColumn(['vehicle', 'make'], dir, 'string'),
        keysetColumn(['vehicle', 'model'], dir, 'string'),
        keysetColumn(['vehicle', 'year'], dir, 'number'),
      ]
    case 'customer':
      return [keysetColumn(['vehicle', 'customer', 'name'], dir, 'string')]
    default:
      // The date the job is presented with: the scheduled start when there is
      // one, else the service date. Records without a start (imported, older)
      // group at the old end: first ascending, last descending.
      return [
        keysetColumn(['startDateTime'], dir, 'date', {
          nullable: true,
          nulls: dir === 'asc' ? 'first' : 'last',
        }),
        keysetColumn(['serviceDate'], dir, 'date'),
      ]
  }
}

/**
 * The columns the list shows, and nothing else. A work order row carries its
 * notes, its description and the whole frozen copy of an issued invoice;
 * fetching all of that for every row on the page and sending it to the
 * browser made the list slow to open for workshops with many invoices.
 * Anything the list starts showing has to be added here.
 */
export const workOrderListSelect = {
  id: true,
  title: true,
  type: true,
  status: true,
  totalAmount: true,
  cost: true,
  serviceDate: true,
  startDateTime: true,
  promisedAt: true,
  updatedAt: true,
  techName: true,
  invoiceNumber: true,
  customerReference: true,
  // The workshop's own status, shown beside the stage in the list.
  customStatus: { select: { name: true, color: true } },
  customer: { select: { id: true, name: true, email: true, phone: true } },
  vehicle: {
    select: {
      id: true,
      make: true,
      model: true,
      year: true,
      licensePlate: true,
      customer: { select: { id: true, name: true, email: true, phone: true } },
    },
  },
} as const
