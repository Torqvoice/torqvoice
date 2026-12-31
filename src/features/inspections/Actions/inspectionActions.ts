'use server'

import { assertInvoiceEditable } from '@/lib/document-lock.server'

import { createDraftRecord } from '@/features/vehicles/Lib/createDraftRecord'
import { createQuoteRecord } from '@/features/quotes/Lib/createQuoteRecord'
import { createQuoteSchema } from '@/features/quotes/Schema/quoteSchema'
import { getTranslations } from 'next-intl/server'
import { loadTaxApplies } from '@/features/settings/Lib/loadTaxApplies'
import {
  applyJobReading,
  jobReadingDate,
  lockJobReading,
} from '@/features/vehicles/Lib/vehicleReading'
import { retotalServiceRecord } from '@/features/vehicles/Lib/retotalServiceRecord'
import { OPEN_SERVICE_STATUSES } from '@/lib/service-record'
import { commonDefectNotes } from '../Lib/commonDefectNotes.server'
import { finishInspection, takeUpInspection } from '../Lib/completeInspection.server'
import { startInspection } from '../Lib/startInspection.server'
import { defectLineText, defectsWorstFirst } from '../Lib/conversion'
import { inspectionCustomer } from '@/features/inspections/Lib/inspectionOwner.server'
import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import {
  createInspectionSchema,
  updateInspectionDetailsSchema,
  updateInspectionItemSchema,
} from '../Schema/inspectionSchema'
import { revalidatePath } from 'next/cache'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { clearedToNull } from '@/lib/clearable'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { zonedDayKey } from '@/lib/timezone'
import { releaseFiles } from '@/lib/files/manager'
import { inspectionFileUrls } from '@/lib/files/collect'
import {
  gateTypeKey,
  isTypeKeyEnabled,
  typeKeySearch,
} from '@/features/vehicles/Lib/typeKeySetting'
import { vehicleName } from '@/lib/vehicle-name'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'

/**
 * The words written on the quote or the job an inspection raises. The customer
 * reads them, so they are in the workshop's language, not that of whoever
 * pressed the button.
 */
async function documentTranslator(organizationId: string) {
  return getTranslations({
    locale: await resolveDocumentLocale(organizationId),
    namespace: 'inspections.page',
  })
}

/**
 * A completed inspection is what its certificate was issued on. A page still
 * open on another computer does not know that, so what it sends is refused
 * here, saying what to do instead.
 */
async function assertInspectionOpen(inspection: { status: string }) {
  if (inspection.status !== 'completed') return
  const t = await getTranslations('inspections.page')
  throw new Error(t('completedLocked'))
}

export async function getInspectionsPaginated(params: {
  page?: number
  pageSize?: number
  search?: string
  status?: string
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
}) {
  return withAuth(
    async ({ organizationId }) => {
      const page = params.page || 1
      const pageSize = params.pageSize || 20
      const skip = (page - 1) * pageSize

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const where: any = { organizationId }

      if (params.status && params.status !== 'all') {
        where.status = params.status
      }

      if (params.search) {
        where.OR = [
          { vehicle: { make: { contains: params.search, mode: 'insensitive' } } },
          { vehicle: { model: { contains: params.search, mode: 'insensitive' } } },
          { vehicle: { licensePlate: { contains: params.search, mode: 'insensitive' } } },
          ...(await typeKeySearch(organizationId, params.search)).map((vehicle) => ({ vehicle })),
          { template: { name: { contains: params.search, mode: 'insensitive' } } },
        ]
      }

      const [records, total, statusCounts] = await Promise.all([
        db.inspection.findMany({
          where,
          include: {
            vehicle: {
              select: { id: true, make: true, model: true, year: true, licensePlate: true },
            },
            template: { select: { id: true, name: true, severityScale: true } },
            items: { select: { id: true, condition: true } },
          },
          orderBy: (() => {
            const dir = params.sortOrder || 'desc'
            switch (params.sortBy) {
              // Column shows "year make model"; sort make, model, year so
              // identical models group together
              case 'vehicle':
                return [
                  { vehicle: { make: dir } },
                  { vehicle: { model: dir } },
                  { vehicle: { year: dir } },
                ]
              case 'template':
                return { template: { name: dir } }
              case 'status':
                return { status: dir }
              case 'createdAt':
                return { createdAt: dir }
              default:
                return { createdAt: 'desc' as const }
            }
          })(),
          skip,
          take: pageSize,
        }),
        db.inspection.count({ where }),
        db.inspection.groupBy({
          by: ['status'],
          where: { organizationId },
          _count: true,
        }),
      ])

      const counts: Record<string, number> = {}
      for (const g of statusCounts) {
        counts[g.status] = g._count
      }

      return {
        records,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
        statusCounts: counts,
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.INSPECTIONS },
      ],
    }
  )
}

export async function getInspection(id: string) {
  return withAuth(
    async ({ organizationId }) => {
      const contact = { id: true, name: true, email: true, phone: true, telegramChatId: true }
      const inspection = await db.inspection.findFirst({
        where: { id, organizationId },
        include: {
          vehicle: {
            select: {
              id: true,
              bodyType: true,
              make: true,
              model: true,
              year: true,
              vin: true,
              hsn: true,
              tsn: true,
              licensePlate: true,
              mileage: true,
              customer: { select: contact },
            },
          },
          template: {
            select: { id: true, name: true, severityScale: true, country: true, standard: true },
          },
          technician: { select: { id: true, name: true } },
          items: { orderBy: { sortOrder: 'asc' } },
          attachments: { orderBy: { createdAt: 'asc' } },
          quotes: {
            select: {
              id: true,
              quoteNumber: true,
              status: true,
              createdAt: true,
              user: { select: { name: true } },
            },
          },
          serviceRecords: {
            select: { id: true, title: true, status: true, invoiceNumber: true, createdAt: true },
            orderBy: { createdAt: 'desc' as const },
          },
          quoteRequests: {
            where: { status: 'pending' },
            select: { id: true, message: true, selectedItemIds: true, createdAt: true },
            orderBy: { createdAt: 'desc' as const },
            take: 1,
          },
        },
      })
      // Missing or foreign-org inspection yields null rather than an error: the
      // page renders its not-found state, and this also runs during the
      // post-delete re-render of the inspection route.
      if (!inspection) return inspection
      const enabled = await isTypeKeyEnabled(organizationId)
      return {
        ...inspection,
        vehicle: {
          ...gateTypeKey(inspection.vehicle, enabled),
          // Who it was done for, so sending it again never reaches a new owner.
          customer: await inspectionCustomer(
            organizationId,
            inspection,
            inspection.vehicle.customer,
            contact
          ),
        },
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.INSPECTIONS },
      ],
    }
  )
}

export async function getVehicleInspections(vehicleId: string) {
  return withAuth(
    async ({ organizationId }) => {
      const inspections = await db.inspection.findMany({
        where: { vehicleId, organizationId },
        include: {
          template: { select: { id: true, name: true } },
          items: { select: { id: true, condition: true } },
        },
        orderBy: { createdAt: 'desc' },
      })
      return inspections
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.INSPECTIONS },
      ],
    }
  )
}

async function invoiceIsEditable(serviceRecordId: string, organizationId: string) {
  try {
    await assertInvoiceEditable(serviceRecordId, organizationId)
    return true
  } catch {
    return false
  }
}

export async function createInspection(input: unknown) {
  return withAuth(
    async ({ userId, organizationId }) => {
      const data = createInspectionSchema.parse(input)

      // Look up technician linked to current user
      const technician = await db.technician.findFirst({
        where: { userId, organizationId, isActive: true },
        select: { id: true },
      })

      const inspection = await startInspection({
        organizationId,
        vehicleId: data.vehicleId,
        templateId: data.templateId,
        technicianId: technician?.id ?? null,
        mileage: data.mileage,
        serviceRecordId: data.serviceRecordId,
        // Not onto an invoice that is locked: the customer has that one.
        readingToJob:
          !!data.serviceRecordId && (await invoiceIsEditable(data.serviceRecordId, organizationId)),
      })

      revalidatePath('/inspections')
      revalidatePath(`/vehicles/${data.vehicleId}`)
      if (data.serviceRecordId) {
        revalidatePath(`/vehicles/${data.vehicleId}/service/${data.serviceRecordId}`)
      }
      return { ...inspection, vehicleId: data.vehicleId }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.CREATE, subject: PermissionSubject.INSPECTIONS },
      ],
      audit: ({ result }) => ({
        action: 'inspection.create',
        entity: 'Inspection',
        entityId: result.id,
        details: { key: 'inspection_create', params: { id: result.id } },
        metadata: { inspectionId: result.id, vehicleId: result.vehicleId },
      }),
    }
  )
}

export async function updateInspectionItem(itemId: string, input: unknown) {
  return withAuth(
    async ({ organizationId }) => {
      const data = updateInspectionItemSchema.parse(input)

      const item = await db.inspectionItem.findFirst({
        where: { id: itemId, inspection: { organizationId } },
        select: { id: true, inspection: { select: { status: true } } },
      })
      if (!item) throw new Error('Inspection item not found')
      await assertInspectionOpen(item.inspection)

      const updated = await db.inspectionItem.update({
        where: { id: itemId },
        data: {
          condition: data.condition,
          notes: clearedToNull(data.notes),
          imageUrls: data.imageUrls,
          measuredValue: data.measuredValue,
          textValue: clearedToNull(data.textValue),
        },
      })

      // A photo taken off the item is not deleted here. The page sends its
      // whole list with every save, and a list from a stale screen (another
      // device, or a save racing an upload) would otherwise cost a file that
      // is still wanted. One that is really unused is picked up by the file
      // sweep a week later, into the trash (lib/files/manager.ts).

      return updated
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.INSPECTIONS },
      ],
    }
  )
}

/**
 * Saves the certificate fields required by Directive 2014/45/EU Annex IV that
 * are not derivable from the checks themselves.
 */
export async function updateInspectionDetails(id: string, input: unknown) {
  return withAuth(
    async ({ organizationId }) => {
      const data = updateInspectionDetailsSchema.parse(input)

      const inspection = await db.inspection.findFirst({
        where: { id, organizationId },
        select: { id: true, status: true },
      })
      if (!inspection) throw new Error('Inspection not found')
      await assertInspectionOpen(inspection)

      // The inspector is chosen from the roster, so the name on the certificate
      // is snapshotted from the technician record rather than trusted from the
      // client — Annex IV(i) has to name someone who actually works here.
      let inspectorName: string | null | undefined
      if (data.technicianId !== undefined) {
        if (data.technicianId === null) {
          inspectorName = null
        } else {
          const technician = await db.technician.findFirst({
            where: { id: data.technicianId, organizationId },
            select: { name: true },
          })
          if (!technician) throw new Error('Technician not found')
          inspectorName = technician.name
        }
      }

      const updated = await db.inspection.update({
        where: { id },
        data: {
          mileage: data.mileage,
          vehicleCategory: data.vehicleCategory,
          certificateNumber: data.certificateNumber,
          technicianId: data.technicianId,
          inspectorName,
          testLocation: data.testLocation,
          nextTestDue: data.nextTestDue,
          notes: data.notes,
        },
      })

      revalidatePath(`/inspections/${id}`)
      return updated
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.INSPECTIONS },
      ],
    }
  )
}

export async function completeInspection(id: string) {
  return withAuth(
    async ({ userId, organizationId }) => {
      const { vehicleId } = await finishInspection(organizationId, userId, id)

      revalidatePath('/inspections')
      revalidatePath(`/inspections/${id}`)
      revalidatePath(`/vehicles/${vehicleId}`)
      return { success: true, inspectionId: id }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.INSPECTIONS },
      ],
      audit: ({ result }) => ({
        action: 'inspection.complete',
        entity: 'Inspection',
        entityId: result.inspectionId,
        details: { key: 'inspection_complete', params: { id: result.inspectionId } },
        metadata: { inspectionId: result.inspectionId },
      }),
    }
  )
}

/** Puts a completed inspection back into progress so its checks can be edited. */
export async function reopenInspection(id: string) {
  return withAuth(
    async ({ organizationId }) => {
      const { vehicleId } = await takeUpInspection(organizationId, id)

      revalidatePath('/inspections')
      revalidatePath(`/inspections/${id}`)
      revalidatePath(`/vehicles/${vehicleId}`)
      return { success: true, inspectionId: id }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.INSPECTIONS },
      ],
      audit: ({ result }) => ({
        action: 'inspection.reopen',
        entity: 'Inspection',
        entityId: result.inspectionId,
        details: { key: 'inspection_reopen', params: { id: result.inspectionId } },
        metadata: { inspectionId: result.inspectionId },
      }),
    }
  )
}

export async function deleteInspection(id: string) {
  return withAuth(
    async ({ organizationId }) => {
      const inspection = await db.inspection.findFirst({
        where: { id, organizationId },
        include: {
          vehicle: { select: { make: true, model: true, year: true, licensePlate: true } },
        },
      })
      if (!inspection) throw new Error('Inspection not found')

      // Its items cascade with it, and their photos are let go afterwards.
      const files = await inspectionFileUrls(organizationId, [id])
      await db.inspection.deleteMany({ where: { id, organizationId } })
      await releaseFiles(files, { organizationId, reason: 'inspection deleted' })
      revalidatePath('/inspections')
      revalidatePath(`/vehicles/${inspection.vehicleId}`)
      const { vehicle } = inspection
      const name = `${vehicleName(vehicle)}${vehicle.licensePlate ? ` (${vehicle.licensePlate})` : ''}`
      return { inspectionId: id, name }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.DELETE, subject: PermissionSubject.INSPECTIONS },
      ],
      audit: ({ result }) => ({
        action: 'inspection.delete',
        entity: 'Inspection',
        entityId: result.inspectionId,
        details: { key: 'inspection_delete', params: { name: result.name } },
        metadata: { inspectionId: result.inspectionId },
      }),
    }
  )
}

/** The defect notes this organization has written most often against each check. */
export async function getCommonDefectNotes(inspectionId: string) {
  return withAuth(({ organizationId }) => commonDefectNotes(organizationId, inspectionId), {
    requiredPermissions: [
      { action: PermissionAction.READ, subject: PermissionSubject.INSPECTIONS },
    ],
  })
}

/**
 * The workshop's active technicians, for choosing who carried out a test.
 *
 * Scoped to inspection rights rather than work-board rights: a tester who can
 * open an inspection has to be able to say who ran it, and this returns
 * nothing but a roster of names.
 */
export async function getInspectionTechnicians() {
  return withAuth(
    async ({ organizationId }) => {
      return db.technician.findMany({
        where: { organizationId, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, color: true },
      })
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.INSPECTIONS },
      ],
    }
  )
}

/**
 * Raises a work order straight from an inspection, skipping the quote.
 *
 * Plenty of customers just say "fix it". Forcing a quote in between means
 * building an estimate nobody asked for and waiting for an approval that has
 * already been given out loud. And a car that passed still has to be paid
 * for, so an inspection with no defects raises a job too.
 *
 * The job opens with a line for the inspection itself, which is what the
 * workshop charges for whatever it found. With `includeDefects` every check
 * that was not OK follows as a line of its own, carrying the check and the
 * technician's note, dangerous first, then major, then minor: the order the
 * work should be done in.
 */
export async function createWorkOrderFromInspection(
  id: string,
  options: { includeDefects?: boolean } = {}
) {
  return withAuth(
    async ({ organizationId, userId }) => {
      const inspection = await db.inspection.findFirst({
        where: { id, organizationId },
        include: {
          vehicle: {
            select: { id: true, customer: { select: { taxExempt: true } } },
          },
          template: { select: { name: true } },
          items: { orderBy: { sortOrder: 'asc' } },
        },
      })
      if (!inspection) throw new Error('Inspection not found')

      const defects = options.includeDefects === false ? [] : defectsWorstFirst(inspection.items)

      const [rate, timeZone, t] = await Promise.all([
        db.appSetting.findUnique({
          where: { organizationId_key: { organizationId, key: 'workshop.defaultLaborRate' } },
          select: { value: true },
        }),
        workshopTimeZone(organizationId),
        documentTranslator(organizationId),
      ])
      const laborRate = Number(rate?.value) || 0

      // One transaction for the number, the link and the lines. The draft
      // used to be committed first, so a failure after it left a numbered,
      // titled job on the board that pointed at nothing.
      const record = await db.$transaction(async (tx) => {
        // Numbered, titled, taxed and scheduled as any other new job is.
        const draft = await createDraftRecord(
          { organizationId, userId },
          {
            vehicleId: inspection.vehicle.id,
            customerId: null,
            customerExempt: inspection.vehicle.customer?.taxExempt ?? false,
            title: null,
            technicianId: inspection.technicianId ?? undefined,
            tx,
          }
        )
        await tx.serviceRecord.update({
          where: { id: draft.id },
          data: {
            description: t('raisedFromInspection', {
              date: zonedDayKey(inspection.createdAt, timeZone),
            }),
            type: defects.length > 0 ? 'repair' : 'inspection',
            inspectionId: inspection.id,
            mileage: inspection.mileage,
          },
        })
        // The job starts with the inspection's reading, which may be news to
        // the vehicle: the rule is in vehicleReading.ts.
        await applyJobReading(tx, {
          organizationId,
          vehicleId: inspection.vehicle.id,
          jobId: draft.id,
          jobDate: jobReadingDate(draft),
          reading: inspection.mileage,
        })
        // Hours start at zero: the workshop prices the job as it works. The
        // lines are labor, taxed or not as the workshop taxes labor.
        const laborTaxable = (await loadTaxApplies(organizationId, tx)).labor
        await tx.serviceLabor.createMany({
          data: [inspection.template.name, ...defects.map(defectLineText)].map((description) => ({
            description,
            hours: 0,
            rate: laborRate,
            total: 0,
            taxable: laborTaxable,
            serviceRecordId: draft.id,
          })),
        })
        await retotalServiceRecord(draft.id, tx)
        return draft
      })

      revalidatePath('/work-orders')
      revalidatePath('/work-board')
      revalidatePath(`/inspections/${id}`)
      revalidatePath(`/vehicles/${inspection.vehicle.id}`)
      return {
        id: record.id,
        invoiceNumber: record.invoiceNumber,
        vehicleId: inspection.vehicle.id,
        defectCount: defects.length,
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.CREATE, subject: PermissionSubject.SERVICES },
      ],
      audit: ({ result }) => ({
        action: 'service.create',
        entity: 'ServiceRecord',
        entityId: result.id,
        details: {
          key: 'service_createFromInspection',
          params: { ref: result.invoiceNumber || result.id },
        },
        metadata: { serviceRecordId: result.id, vehicleId: result.vehicleId },
      }),
    }
  )
}

/**
 * Raises a quote from an inspection: a line for the inspection itself, then
 * every check that was not OK, worst first, each carrying the technician's
 * note. Built here from what the database holds rather than from what the
 * page was showing, so a note typed after the page loaded is on the quote.
 *
 * When the customer has asked for a quote from their link, the quote is
 * their request: only the checks they ticked, in checklist order, and their
 * message carried in the quote's notes. Pricing what they did not ask for
 * is a conversation for the desk, not a line to surprise them with.
 */
export async function createQuoteFromInspection(id: string) {
  return withAuth(
    async ({ organizationId, userId }) => {
      const inspection = await db.inspection.findFirst({
        where: { id, organizationId },
        include: {
          vehicle: {
            select: {
              id: true,
              make: true,
              model: true,
              year: true,
              customer: { select: { id: true } },
            },
          },
          template: { select: { name: true } },
          items: { orderBy: { sortOrder: 'asc' } },
          quoteRequests: {
            where: { status: 'pending' },
            select: { id: true, message: true, selectedItemIds: true },
            orderBy: { createdAt: 'desc' as const },
            take: 1,
          },
        },
      })
      if (!inspection) throw new Error('Inspection not found')

      const [rate, t] = await Promise.all([
        db.appSetting.findUnique({
          where: { organizationId_key: { organizationId, key: 'workshop.defaultLaborRate' } },
          select: { value: true },
        }),
        documentTranslator(organizationId),
      ])
      // The workshop's rate waits on every line, as on a job raised from an
      // inspection: the hours are what is left to fill in.
      const laborRate = Number(rate?.value) || 0
      const vehicle = inspection.vehicle
      // Whose inspection it is, and who asked for the quote from its link.
      const customer = await inspectionCustomer(organizationId, inspection, vehicle.customer, {
        id: true,
      })
      const request = inspection.quoteRequests?.[0] ?? null
      const requested = request
        ? inspection.items.filter((item) => request.selectedItemIds.includes(item.id))
        : []
      // A request whose checks were all deleted since falls back to the defects.
      const lines = requested.length > 0 ? requested : defectsWorstFirst(inspection.items)
      const message = request?.message?.trim()
      const quote = await createQuoteRecord(
        { organizationId, userId },
        createQuoteSchema.parse({
          title: t('quoteTitle', {
            vehicle: `${vehicleName(vehicle)}`,
          }),
          vehicleId: vehicle.id,
          customerId: customer?.id,
          inspectionId: inspection.id,
          status: 'draft',
          notes: request
            ? [t('quoteFromRequestNote'), message ? t('quoteCustomerSaid', { message }) : '']
                .filter(Boolean)
                .join('\n')
            : undefined,
          laborItems: [inspection.template.name, ...lines.map(defectLineText)].map(
            (description) => ({ description, hours: 0, rate: laborRate, total: 0 })
          ),
        })
      )

      // Answered only now that there is a quote, so a request whose quote could
      // not be written is still waiting on the dashboard and the inspection.
      if (request) {
        await db.inspectionQuoteRequest.updateMany({
          where: { id: request.id, organizationId, status: 'pending' },
          data: { status: 'quoted' },
        })
      }

      revalidatePath('/')
      revalidatePath('/quotes')
      revalidatePath(`/inspections/${id}`)
      return { id: quote.id, quoteNumber: quote.quoteNumber }
    },
    {
      requiredPermissions: [{ action: PermissionAction.CREATE, subject: PermissionSubject.QUOTES }],
      audit: ({ result }) => ({
        action: 'quote.create',
        entity: 'Quote',
        entityId: result.id,
        details: { key: 'quote_create', params: { ref: result.quoteNumber || result.id } },
        metadata: { quoteId: result.id },
      }),
    }
  )
}

/**
 * The jobs an inspection could be linked to instead of raising a new one: this
 * car's open jobs that are not already the work of another inspection. The
 * desk books "inspection" as a job a week ahead, and on the day the
 * technician's checklist should land on that booking, not beside it.
 */
export async function getLinkableWorkOrders(inspectionId: string) {
  return withAuth(
    async ({ organizationId }) => {
      const inspection = await db.inspection.findFirst({
        where: { id: inspectionId, organizationId },
        select: { vehicleId: true },
      })
      if (!inspection) throw new Error('Inspection not found')

      return db.serviceRecord.findMany({
        where: {
          organizationId,
          vehicleId: inspection.vehicleId,
          inspectionId: null,
          status: { in: [...OPEN_SERVICE_STATUSES] },
        },
        select: {
          id: true,
          title: true,
          invoiceNumber: true,
          type: true,
          status: true,
          startDateTime: true,
          createdAt: true,
        },
        orderBy: [{ startDateTime: 'desc' }, { createdAt: 'desc' }],
        take: 20,
      })
    },
    {
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SERVICES }],
    }
  )
}

/**
 * Puts the inspection on a job that already exists. The job gets a line for
 * the inspection unless it already carries one, and with `includeDefects`
 * every check that was not OK follows, as when a job is raised fresh.
 */
export async function linkWorkOrderToInspection(
  id: string,
  serviceRecordId: string,
  options: { includeDefects?: boolean } = {}
) {
  return withAuth(
    async ({ organizationId }) => {
      const inspection = await db.inspection.findFirst({
        where: { id, organizationId },
        include: {
          template: { select: { name: true } },
          items: { orderBy: { sortOrder: 'asc' } },
        },
      })
      if (!inspection) throw new Error('Inspection not found')

      const job = await db.serviceRecord.findFirst({
        where: { id: serviceRecordId, organizationId, vehicleId: inspection.vehicleId },
        select: {
          id: true,
          vehicleId: true,
          invoiceNumber: true,
          inspectionId: true,
          mileage: true,
          startDateTime: true,
          serviceDate: true,
          laborItems: { select: { description: true } },
        },
      })
      if (!job) throw new Error('Work order not found')
      if (job.inspectionId && job.inspectionId !== inspection.id) {
        throw new Error('That work order already has an inspection')
      }

      const defects = options.includeDefects === false ? [] : defectsWorstFirst(inspection.items)
      const hasInspectionLine = job.laborItems.some(
        (line) => line.description.trim() === inspection.template.name.trim()
      )
      const rate = await db.appSetting.findUnique({
        where: { organizationId_key: { organizationId, key: 'workshop.defaultLaborRate' } },
        select: { value: true },
      })
      const laborRate = Number(rate?.value) || 0
      // Lines for the job are a change to what it owes, so they wait for the
      // invoice's lock like any other edit; a link that adds none does not.
      if (!hasInspectionLine || defects.length > 0) {
        await assertInvoiceEditable(job.id, organizationId)
      }

      await db.$transaction(async (tx) => {
        // What the job read before, under its row lock (vehicleReading.ts).
        const before = await lockJobReading(tx, { organizationId, jobId: job.id })
        // Moved to another vehicle since it was looked up: it is no longer a
        // job this inspection may land on.
        if (!before || before.vehicleId !== inspection.vehicleId) {
          throw new Error('Work order not found')
        }
        await tx.serviceRecord.update({
          where: { id: job.id },
          data: { inspectionId: inspection.id, mileage: inspection.mileage ?? undefined },
        })
        // The inspection's reading is now the job's, and may be news to the
        // vehicle: the rule is in vehicleReading.ts.
        if (inspection.mileage != null) {
          await applyJobReading(tx, {
            organizationId,
            vehicleId: inspection.vehicleId,
            jobId: job.id,
            jobDate: jobReadingDate(job),
            reading: inspection.mileage,
            previousReading: before.mileage,
          })
        }
        const lines = [
          ...(hasInspectionLine ? [] : [inspection.template.name]),
          ...defects.map(defectLineText),
        ]
        if (lines.length > 0) {
          const laborTaxable = (await loadTaxApplies(organizationId, tx)).labor
          await tx.serviceLabor.createMany({
            data: lines.map((description) => ({
              description,
              hours: 0,
              rate: laborRate,
              total: 0,
              taxable: laborTaxable,
              serviceRecordId: job.id,
            })),
          })
          await retotalServiceRecord(job.id, tx)
        }
      })

      revalidatePath('/work-orders')
      revalidatePath(`/inspections/${id}`)
      revalidatePath(`/vehicles/${inspection.vehicleId}/service/${job.id}`)
      return {
        id: job.id,
        vehicleId: inspection.vehicleId,
        invoiceNumber: job.invoiceNumber,
        defectCount: defects.length,
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
      audit: ({ result }) => ({
        action: 'service.update',
        entity: 'ServiceRecord',
        entityId: result.id,
        details: { key: 'service_update', params: { ref: result.invoiceNumber || result.id } },
        metadata: { serviceRecordId: result.id, vehicleId: result.vehicleId, linkedInspection: id },
      }),
    }
  )
}
