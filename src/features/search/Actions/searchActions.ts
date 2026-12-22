'use server'

import { TYPED_VEHICLE_SELECT, typedVehicleMatch } from '@/features/quotes/Lib/typedVehicle'
import { fleetNumberMatch, isFleetNumberEnabled } from '@/features/vehicles/Lib/fleetNumberSetting'
import { isCustomerReferenceEnabled } from '@/features/customer-reference/Lib/referenceSetting'
import { db } from '@/lib/db'
import { Prisma } from '@/generated/prisma/client'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { isTireHotelEnabled } from '@/features/tire-hotel/Lib/tireHotelSettings'
import { searchYear } from '@/features/vehicles/Lib/searchYear'
import { searchWordsOf, typeKeySearchTerms } from '@/features/vehicles/Lib/typeKey'
import { partIdsWithTagContaining } from '@/features/inventory/Lib/tagSearch.server'
import { isTypeKeyEnabled } from '@/features/vehicles/Lib/typeKeySetting'
import { accessFor } from '@/lib/viewer-access'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { listAppointments } from '@/features/calendar/Lib/appointmentList.server'
import { equipmentEnabled } from '@/features/equipment/Lib/equipmentGate.server'
import { equipmentSerialMatch } from '@/features/equipment/Lib/equipmentSearch'
import { withMatchedEquipment } from '@/features/equipment/Lib/equipmentSearch.server'

export async function getRecentCustomers() {
  return withAuth(
    async (ctx) => {
      // Their email and phone come along, so only for a role that may see them.
      if (!(await accessFor(ctx)).reads(PermissionSubject.CUSTOMERS)) return []
      const { organizationId } = ctx
      const customers = await db.customer.findMany({
        where: { organizationId },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          company: true,
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      })
      return customers
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.DASHBOARD },
      ],
    }
  )
}

export async function globalSearch(query: string) {
  return withAuth(
    async (ctx) => {
      const { organizationId } = ctx
      if (!query || query.trim().length < 2) {
        return {
          vehicles: [],
          customers: [],
          services: [],
          parts: [],
          quotes: [],
          reminders: [],
          inspections: [],
          tireSets: [],
          appointments: [],
        }
      }

      const q = query.trim()
      const mode = 'insensitive' as Prisma.QueryMode
      const words = searchWordsOf(q)
      // Digits-only version for phone matching (strips +, spaces, dashes, parens)
      const digitsOnly = q.replace(/[\s\-\+\(\)]/g, '')
      const isPhoneLike = /^\d{3,}$/.test(digitsOnly)

      // For multi-word queries, each word must match at least one field (AND logic).
      // For single-word queries, behavior is the same as before.

      // The German type key matches like the plate does, for a workshop that
      // records it: "0603", "BFQ", or the pair as one word.
      const typeKeyOn = await isTypeKeyEnabled(organizationId)
      const typeKeyMatch = (word: string): Prisma.VehicleWhereInput[] =>
        typeKeyOn ? typeKeySearchTerms(word) : []

      // The customer's reference / PO finds its work order or quote, for a
      // workshop that uses the field. Off, it neither matches nor comes back.
      const referenceOn = await isCustomerReferenceEnabled(organizationId)
      const referenceMatch = (
        word: string
      ): { customerReference: Prisma.StringNullableFilter }[] =>
        referenceOn ? [{ customerReference: { contains: word, mode } }] : []

      // The fleet / unit number finds its vehicle, for a workshop that uses
      // it. Off, it neither matches nor comes back.
      const fleetNumberOn = await isFleetNumberEnabled(organizationId)

      // A serial number of equipment fitted to a vehicle (a crane, a tail
      // lift) finds the vehicle it is on now, for a workshop that records
      // equipment. Off, the query is what it always was.
      const equipmentOn = await equipmentEnabled(organizationId)

      const vehicleWhere: Prisma.VehicleWhereInput = {
        organizationId,
        AND: words.map((word) => {
          const or: Prisma.VehicleWhereInput[] = [
            { make: { contains: word, mode } },
            { model: { contains: word, mode } },
            { licensePlate: { contains: word, mode } },
            { vin: { contains: word, mode } },
            ...typeKeyMatch(word),
            ...fleetNumberMatch(word, fleetNumberOn),
            ...equipmentSerialMatch(organizationId, word, equipmentOn),
            { customer: { name: { contains: word, mode } } },
          ]
          const year = searchYear(word)
          if (year !== null) {
            or.push({ year })
          }
          return { OR: or }
        }),
      }

      // The palette opens for everyone with a dashboard, and finds for each
      // role only the kinds of record its own pages would show it.
      const { reads } = await accessFor(ctx)
      const vehiclesOn = reads(PermissionSubject.VEHICLES)
      const jobsOn = reads(PermissionSubject.SERVICES) || reads(PermissionSubject.WORK_ORDERS)
      // Appointments live on the calendar, and seeing the calendar is reading
      // jobs: a role that cannot open it is not shown them here either.
      const appointmentsOn = reads(PermissionSubject.SERVICES)

      // Tire sets are looked up at the desk by plate, customer or shelf code —
      // "where are the Hansen tires" is the question, and the answer is a shelf.
      // Only searched when the module is on, so a shop without it pays nothing.
      const tireHotelOn =
        reads(PermissionSubject.TIRE_HOTEL) && (await isTireHotelEnabled(organizationId))

      const [
        vehicles,
        customers,
        services,
        parts,
        quotes,
        reminders,
        inspections,
        tireSets,
        appointments,
      ] = await Promise.all([
        vehiclesOn
          ? db.vehicle.findMany({
              where: vehicleWhere,
              select: {
                id: true,
                make: true,
                model: true,
                year: true,
                licensePlate: true,
                hsn: true,
                tsn: true,
                ...(fleetNumberOn ? { fleetNumber: true } : {}),
              },
              take: 10,
            })
          : Promise.resolve([]),
        reads(PermissionSubject.CUSTOMERS)
          ? (async () => {
              // For phone-like queries, use raw SQL to strip formatting before matching
              if (isPhoneLike) {
                const phoneCustomers = await db.$queryRaw<
                  {
                    id: string
                    name: string
                    email: string | null
                    phone: string | null
                    company: string | null
                  }[]
                >`
            SELECT id, name, email, phone, company
            FROM "public"."customers"
            WHERE "organizationId" = ${organizationId}
              AND REGEXP_REPLACE(phone, '[^0-9]', '', 'g') LIKE ${'%' + digitsOnly + '%'}
            LIMIT 10
          `
                // Fetch vehicles for matched customers
                const customerIds = phoneCustomers.map((c) => c.id)
                const customerVehicles =
                  customerIds.length > 0
                    ? await db.vehicle.findMany({
                        where: { customerId: { in: customerIds }, isArchived: false },
                        select: {
                          id: true,
                          make: true,
                          model: true,
                          year: true,
                          licensePlate: true,
                          customerId: true,
                        },
                        take: 25,
                        orderBy: { updatedAt: 'desc' },
                      })
                    : []
                return phoneCustomers.map((c) => ({
                  ...c,
                  vehicles: customerVehicles
                    .filter((v) => v.customerId === c.id)
                    .slice(0, 5)
                    .map(({ customerId: _, ...v }) => v),
                }))
              }
              // Standard text search
              return db.customer.findMany({
                where: {
                  organizationId,
                  AND: words.map((word) => ({
                    OR: [
                      { name: { contains: word, mode } },
                      { email: { contains: word, mode } },
                      { phone: { contains: word, mode } },
                      { company: { contains: word, mode } },
                    ],
                  })),
                },
                select: {
                  id: true,
                  name: true,
                  email: true,
                  phone: true,
                  company: true,
                  vehicles: {
                    where: { isArchived: false },
                    select: {
                      id: true,
                      make: true,
                      model: true,
                      year: true,
                      licensePlate: true,
                    },
                    take: 5,
                    orderBy: { updatedAt: 'desc' },
                  },
                },
                take: 10,
              })
            })()
          : Promise.resolve([]),
        jobsOn
          ? db.serviceRecord.findMany({
              where: {
                organizationId,
                AND: words.map((word) => ({
                  OR: [
                    { title: { contains: word, mode } },
                    { invoiceNumber: { contains: word, mode } },
                    { techName: { contains: word, mode } },
                    ...referenceMatch(word),
                  ],
                })),
              },
              select: {
                id: true,
                title: true,
                invoiceNumber: true,
                customerReference: referenceOn,
                vehicle: {
                  select: {
                    id: true,
                    make: true,
                    model: true,
                    year: true,
                    licensePlate: true,
                  },
                },
              },
              take: 10,
            })
          : Promise.resolve([]),
        reads(PermissionSubject.INVENTORY)
          ? (async () => {
              // Tags are a text array Prisma cannot search by "contains", so the
              // parts a word finds in a tag are looked up first, per word, for
              // the first few words of a query.
              const tagged = await Promise.all(
                words.map((word, i) =>
                  i < 8 ? partIdsWithTagContaining(organizationId, word) : Promise.resolve([])
                )
              )
              return db.inventoryPart.findMany({
                where: {
                  organizationId,
                  isArchived: false,
                  AND: words.map((word, i) => ({
                    OR: [
                      { name: { contains: word, mode } },
                      { partNumber: { contains: word, mode } },
                      { supplier: { contains: word, mode } },
                      { id: { in: tagged[i] } },
                    ],
                  })),
                },
                select: {
                  id: true,
                  name: true,
                  partNumber: true,
                  quantity: true,
                  trackStock: true,
                  unit: true,
                },
                take: 10,
              })
            })()
          : Promise.resolve([]),
        reads(PermissionSubject.QUOTES)
          ? db.quote.findMany({
              where: {
                organizationId,
                AND: words.map((word) => ({
                  OR: [
                    { title: { contains: word, mode } },
                    { quoteNumber: { contains: word, mode } },
                    { customer: { name: { contains: word, mode } } },
                    // A vehicle that is only on the quote has no row of its own to find.
                    ...typedVehicleMatch(word),
                    ...referenceMatch(word),
                  ],
                })),
              },
              select: {
                id: true,
                ...TYPED_VEHICLE_SELECT,
                title: true,
                quoteNumber: true,
                status: true,
                customerReference: referenceOn,
              },
              take: 10,
            })
          : Promise.resolve([]),
        vehiclesOn
          ? db.reminder.findMany({
              where: {
                organizationId,
                AND: words.map((word) => ({
                  OR: [
                    { title: { contains: word, mode } },
                    { description: { contains: word, mode } },
                    { vehicle: { make: { contains: word, mode } } },
                    { vehicle: { model: { contains: word, mode } } },
                    { vehicle: { licensePlate: { contains: word, mode } } },
                    ...typeKeyMatch(word).map((vehicle) => ({ vehicle })),
                    { customer: { name: { contains: word, mode } } },
                  ],
                })),
              },
              select: {
                id: true,
                title: true,
                dueDate: true,
                isCompleted: true,
                customer: { select: { id: true, name: true } },
                vehicle: {
                  select: {
                    id: true,
                    make: true,
                    model: true,
                    year: true,
                    licensePlate: true,
                  },
                },
              },
              take: 10,
            })
          : Promise.resolve([]),
        reads(PermissionSubject.INSPECTIONS)
          ? db.inspection.findMany({
              where: {
                organizationId,
                AND: words.map((word) => ({
                  OR: [
                    { template: { name: { contains: word, mode } } },
                    { notes: { contains: word, mode } },
                    { vehicle: { make: { contains: word, mode } } },
                    { vehicle: { model: { contains: word, mode } } },
                    { vehicle: { licensePlate: { contains: word, mode } } },
                    ...typeKeyMatch(word).map((vehicle) => ({ vehicle })),
                  ],
                })),
              },
              select: {
                id: true,
                status: true,
                createdAt: true,
                template: { select: { name: true } },
                vehicle: {
                  select: {
                    id: true,
                    make: true,
                    model: true,
                    year: true,
                    licensePlate: true,
                  },
                },
              },
              take: 10,
            })
          : Promise.resolve([]),
        tireHotelOn
          ? db.tireSet.findMany({
              where: {
                organizationId,
                AND: words.map((word) => ({
                  OR: [
                    { reference: { contains: word, mode } },
                    { brand: { contains: word, mode } },
                    { size: { contains: word, mode } },
                    { location: { code: { contains: word, mode } } },
                    { customer: { name: { contains: word, mode } } },
                    { vehicle: { make: { contains: word, mode } } },
                    { vehicle: { model: { contains: word, mode } } },
                    { vehicle: { licensePlate: { contains: word, mode } } },
                    ...typeKeyMatch(word).map((vehicle) => ({ vehicle })),
                  ],
                })),
              },
              select: {
                id: true,
                reference: true,
                season: true,
                size: true,
                quantity: true,
                status: true,
                location: { select: { code: true } },
                customer: { select: { id: true, name: true } },
                vehicle: {
                  select: {
                    id: true,
                    make: true,
                    model: true,
                    year: true,
                    licensePlate: true,
                  },
                },
              },
              // Stored sets first: a released set is history, and the desk is
              // almost always asking about something still on a shelf.
              orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
              take: 10,
            })
          : Promise.resolve([]),
        // The phone rings and somebody asks "when am I booked?": found by
        // what it is, who it is with or the car, the coming ones first.
        appointmentsOn
          ? (async () =>
              listAppointments(
                {
                  organizationId,
                  AND: words.map((word) => ({
                    OR: [
                      { title: { contains: word, mode } },
                      { description: { contains: word, mode } },
                      { customer: { name: { contains: word, mode } } },
                      { vehicle: { customer: { name: { contains: word, mode } } } },
                      { vehicle: { make: { contains: word, mode } } },
                      { vehicle: { model: { contains: word, mode } } },
                      { vehicle: { licensePlate: { contains: word, mode } } },
                      ...typeKeyMatch(word).map((vehicle) => ({ vehicle })),
                    ],
                  })),
                },
                { timeZone: await workshopTimeZone(organizationId), upcoming: 6, past: 4 }
              ))()
          : Promise.resolve([]),
      ])

      return {
        vehicles: equipmentOn
          ? await withMatchedEquipment(organizationId, vehicles, words)
          : vehicles,
        // A customer's vehicles are listed under them.
        customers: vehiclesOn ? customers : customers.map((c) => ({ ...c, vehicles: [] })),
        services,
        parts,
        quotes,
        reminders,
        inspections,
        tireSets,
        appointments,
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.DASHBOARD },
      ],
    }
  )
}
