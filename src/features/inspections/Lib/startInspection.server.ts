import 'server-only'
import { type TxClient, db } from '@/lib/db'
import {
  applyJobReading,
  jobReadingDate,
  lockJobReading,
} from '@/features/vehicles/Lib/vehicleReading'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { addInterval, dueDateInstant } from './testIntervals'

/**
 * Starting an inspection: the checklist's checks copied onto a new one, and
 * the inspection put on the job it is the work of.
 *
 * The web's action and the technician app's API both start one here after
 * their own sign-in and permission checks, so an inspection is the same
 * record whichever screen it was started from. Nothing here revalidates a
 * page; the caller does.
 */

/** The job already has an inspection; it carries which, so a caller can open it. */
export class JobHasInspectionError extends Error {
  constructor(readonly inspectionId: string | null) {
    super('That work order already has an inspection')
    this.name = 'JobHasInspectionError'
  }
}

export interface StartInspection {
  organizationId: string
  vehicleId: string
  templateId: string
  /** The technician doing it, or null when nobody with a technician row started it. */
  technicianId: string | null
  mileage?: number | null
  /** The booked job this inspection is the work of. */
  serviceRecordId?: string
  /**
   * Also write the mileage on the job, by the rule in vehicleReading.ts, when
   * the job has none yet. It is asked for once, standing at the dashboard, and
   * it is the job's reading as much as the inspection's.
   */
  readingToJob?: boolean
}

export async function startInspection(input: StartInspection) {
  const { organizationId, vehicleId, templateId, serviceRecordId } = input

  // Verify vehicle belongs to org
  const vehicle = await db.vehicle.findFirst({ where: { id: vehicleId, organizationId } })
  if (!vehicle) throw new Error('Vehicle not found')

  // Verify template belongs to org
  const template = await db.inspectionTemplate.findFirst({
    where: { id: templateId, organizationId },
    include: {
      sections: {
        include: { items: { orderBy: { sortOrder: 'asc' } } },
        orderBy: { sortOrder: 'asc' },
      },
    },
  })
  if (!template) throw new Error('Template not found')

  // Started from a booked job: the job has to be this car's, and not
  // already the work of another inspection.
  if (serviceRecordId) {
    const job = await db.serviceRecord.findFirst({
      where: { id: serviceRecordId, organizationId, vehicleId },
      select: { id: true, inspectionId: true },
    })
    if (!job) throw new Error('Work order not found')
    if (job.inspectionId) throw new JobHasInspectionError(job.inspectionId)
  }

  // The checklist's own interval, counted on the workshop's calendar. Saved
  // from the start, so the date on screen is always the one on the report.
  let nextTestDue: Date | null = null
  if (template.nextTestMonths) {
    const timeZone = await workshopTimeZone(organizationId)
    nextTestDue = dueDateInstant(
      addInterval(new Date(), template.nextTestMonths, timeZone),
      timeZone
    )
  }

  return db.$transaction(async (tx) => {
    const created = await tx.inspection.create({
      data: {
        vehicleId,
        templateId,
        mileage: input.mileage,
        technicianId: input.technicianId,
        // Snapshotted so editing the template later cannot relabel a
        // certificate that has already been issued from this inspection.
        severityScale: template.severityScale,
        country: template.country,
        nextTestDue,
        organizationId,
      },
    })

    // Copy template items into inspection items with globally unique sortOrder
    // so sections always appear in a stable order when sorted by sortOrder.
    // The whole check definition is copied, not just the name, so editing or
    // deleting the template later cannot change what an issued inspection says.
    const items = template.sections.flatMap((section, sIdx) =>
      section.items.map((item) => ({
        name: item.name,
        section: section.name,
        sectionCode: section.code,
        description: item.description,
        code: item.code,
        sortOrder: sIdx * 1000 + item.sortOrder,
        inputType: item.inputType,
        unit: item.unit,
        minValue: item.minValue,
        maxValue: item.maxValue,
        choices: item.choices,
        required: item.required,
        photoRequired: item.photoRequired,
        allowNotApplicable: item.allowNotApplicable,
        defaultSeverity: item.defaultSeverity,
        defectSuggestions: item.defectSuggestions,
        inspectionId: created.id,
      }))
    )

    if (items.length > 0) {
      await tx.inspectionItem.createMany({ data: items })
    }

    if (serviceRecordId) {
      // Only while the job still has none: the desk and the phone starting
      // one at the same moment must not leave the first one orphaned.
      const claimed = await tx.serviceRecord.updateMany({
        where: { id: serviceRecordId, organizationId, inspectionId: null },
        data: { inspectionId: created.id },
      })
      if (claimed.count === 0) {
        const taken = await tx.serviceRecord.findFirst({
          where: { id: serviceRecordId, organizationId },
          select: { inspectionId: true },
        })
        throw new JobHasInspectionError(taken?.inspectionId ?? null)
      }
      if (input.readingToJob && input.mileage != null) {
        await writeJobReading(tx, {
          organizationId,
          jobId: serviceRecordId,
          mileage: input.mileage,
        })
      }
    }

    return created
  })
}

/**
 * An inspection's reading written on its job, and from there the vehicle's:
 * when the job has none, or still has the one being replaced. A reading taken
 * at check-in or typed at the desk is somebody else's and is left alone.
 */
export async function writeJobReading(
  tx: TxClient,
  args: {
    organizationId: string
    jobId: string
    mileage: number | null
    replacing?: number | null
  }
) {
  const { organizationId, jobId, mileage } = args
  const locked = await lockJobReading(tx, { organizationId, jobId })
  if (!locked?.vehicleId) return
  if (locked.mileage != null && locked.mileage !== args.replacing) return
  if (locked.mileage === mileage) return
  const job = await tx.serviceRecord.findFirst({
    where: { id: jobId, organizationId },
    select: { startDateTime: true, serviceDate: true },
  })
  if (!job) return
  await tx.serviceRecord.updateMany({
    where: { id: jobId, organizationId },
    data: { mileage },
  })
  await applyJobReading(tx, {
    organizationId,
    vehicleId: locked.vehicleId,
    jobId,
    jobDate: jobReadingDate(job),
    reading: mileage,
    previousReading: locked.mileage,
  })
}
