import { z } from 'zod'
import { db } from '@/lib/db'
import { READING_MAX } from '@/lib/input-limits'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, apiOk, withApiAuth } from '@/lib/with-api-auth'
import { appLocale } from '@/features/condition-map/Lib/checkinAccess.server'
import { writeJobReading } from '@/features/inspections/Lib/startInspection.server'
import {
  loadTechInspection,
  techInspectionFor,
} from '@/features/inspections/Lib/techInspection.server'
import { jobScopeFor } from '@/features/workboard/Lib/jobTeam'

type Params = { params: Promise<{ id: string }> }

const NOT_THEIRS = 'That inspection is not on your list.'

/**
 * One inspection with everything the technician needs to do it: the vehicle,
 * every check with what is recorded on it, the phrases offered for each in
 * the phone's language, and the files. See loadTechInspection.
 */
export async function GET(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id } = await params
      const inspection = await loadTechInspection(
        ctx,
        id,
        await appLocale(request, ctx.organizationId)
      )
      if (!inspection) return apiError(404, 'not_found', NOT_THEIRS)
      return apiOk(inspection)
    },
    {
      requireTechnician: true,
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SERVICES }],
      // Read again whenever it changes, by every phone behind the
      // workshop's one address.
      rateLimit: { limit: 120, windowMs: 60_000 },
    }
  )
}

const patchSchema = z
  .object({
    mileage: z.number().int().min(0).max(READING_MAX).nullable().optional(),
    /** The remarks on the report. */
    notes: z.string().max(5000).nullable().optional(),
  })
  .refine((v) => v.mileage !== undefined || v.notes !== undefined, 'Nothing to change')

export async function PATCH(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id } = await params
      const inspection = await techInspectionFor(ctx, id)
      if (!inspection) return apiError(404, 'not_found', NOT_THEIRS)
      const parsed = patchSchema.safeParse(await request.json().catch(() => null))
      if (!parsed.success) return apiError(400, 'invalid_request', 'Send a mileage or notes.')
      const { mileage, notes } = parsed.data

      const saved = await db.$transaction(async (tx) => {
        // One correction at a time: the reading the job is asked to let go of
        // is the one this inspection has now, not the one read above.
        await tx.$queryRaw`SELECT id FROM "public"."inspections" WHERE id = ${inspection.id} FOR UPDATE`
        const before = await tx.inspection.findFirst({
          where: { id: inspection.id, organizationId: ctx.organizationId },
          select: { mileage: true },
        })
        const written = await tx.inspection.updateMany({
          where: {
            id: inspection.id,
            organizationId: ctx.organizationId,
            status: { not: 'completed' },
          },
          data: { mileage, notes: notes === undefined ? undefined : notes?.trim() || null },
        })
        if (written.count === 0 || mileage === undefined) return written.count > 0
        // A reading typed wrong when the inspection was started went to the
        // job as well, and is put right there too. One the job got from
        // somebody else is left alone. Cleared here, it is cleared there, or
        // the right one could not take its place afterwards.
        const job = await tx.serviceRecord.findFirst({
          where: {
            inspectionId: inspection.id,
            organizationId: ctx.organizationId,
            ...jobScopeFor(ctx),
          },
          select: { id: true },
          orderBy: { createdAt: 'desc' },
        })
        if (job) {
          await writeJobReading(tx, {
            organizationId: ctx.organizationId,
            jobId: job.id,
            mileage,
            replacing: before?.mileage,
          })
        }
        return true
      })
      if (!saved) {
        return apiError(409, 'conflict', 'This inspection is completed. Reopen it to change it.', {
          reason: 'completed',
        })
      }
      return apiOk({ mileage, notes })
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
