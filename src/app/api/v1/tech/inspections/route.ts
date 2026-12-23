import { z } from 'zod'
import { logAudit } from '@/lib/audit'
import { READING_MAX } from '@/lib/input-limits'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { addZonedDays, startOfZonedDay } from '@/lib/timezone'
import { apiError, apiOk, withApiAuth } from '@/lib/with-api-auth'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { checkinJobFor, noteArrival } from '@/features/condition-map/Lib/checkinAccess.server'
import {
  JobHasInspectionError,
  startInspection,
} from '@/features/inspections/Lib/startInspection.server'
import { openInspections } from '@/features/inspections/Lib/techInspection.server'
import { db } from '@/lib/db'

/**
 * The technician's own unfinished inspections. Those that are the work of a
 * job they can open carry its `jobId`: the app shows them on the job, and
 * lists the rest (one planned on the board without a job) by themselves.
 */
export async function GET(request: Request) {
  return withApiAuth(
    request,
    async (ctx) => {
      const timeZone = await workshopTimeZone(ctx.organizationId)
      const endOfToday = addZonedDays(startOfZonedDay(new Date(), timeZone), 1, timeZone)
      return apiOk({ inspections: await openInspections(ctx, endOfToday) })
    },
    {
      requireTechnician: true,
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SERVICES }],
    }
  )
}

const startSchema = z.object({
  jobId: z.string().min(1),
  checklistId: z.string().min(1),
  /** On the dashboard now. Also the job's own reading when it has none yet. */
  mileage: z.number().int().min(0).max(READING_MAX).nullable().optional(),
})

/**
 * Starts the inspection a job is for. A job has one: asked again, or while
 * the desk did, it answers 409 with `details.inspectionId`, the one to open.
 */
export async function POST(request: Request) {
  return withApiAuth(
    request,
    async (ctx) => {
      const parsed = startSchema.safeParse(await request.json().catch(() => null))
      if (!parsed.success) {
        return apiError(400, 'invalid_request', 'Say which job and which checklist.')
      }
      const { jobId, checklistId, mileage } = parsed.data
      const job = await checkinJobFor(ctx, jobId)
      if (!job) return apiError(404, 'not_found', 'That job is not on your list.')

      const checklist = await db.inspectionTemplate.findFirst({
        where: { id: checklistId, organizationId: ctx.organizationId },
        select: { id: true },
      })
      if (!checklist) return apiError(404, 'not_found', 'That checklist is no longer there.')

      // The lane the job is in, for somebody with a row per lane; one of
      // their own when the job is a colleague's they help on.
      const lead = await db.serviceRecord.findFirst({
        where: { id: job.id, organizationId: ctx.organizationId },
        select: { technicianId: true },
      })
      const technicianId =
        ctx.technicianIds.find((id) => id === lead?.technicianId) ?? ctx.technicianIds[0]

      let inspection: { id: string }
      try {
        inspection = await startInspection({
          organizationId: ctx.organizationId,
          vehicleId: job.vehicleId,
          templateId: checklist.id,
          technicianId,
          mileage,
          serviceRecordId: job.id,
          readingToJob: true,
        })
      } catch (err) {
        if (err instanceof JobHasInspectionError) {
          return apiError(409, 'conflict', 'This job already has an inspection.', {
            reason: 'exists',
            inspectionId: err.inspectionId,
          })
        }
        throw err
      }
      // The car is on the lift: a booking is a booking no longer.
      await noteArrival(ctx.organizationId, job)

      await logAudit(ctx, {
        action: 'inspection.create',
        entity: 'Inspection',
        entityId: inspection.id,
        details: { key: 'inspection_create', params: { id: inspection.id } },
        metadata: {
          inspectionId: inspection.id,
          vehicleId: job.vehicleId,
          serviceRecordId: job.id,
          via: 'tech-inspection',
        },
      })
      return apiOk({ id: inspection.id }, 201)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
