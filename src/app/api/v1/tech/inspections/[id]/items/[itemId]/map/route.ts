import { z } from 'zod'
import { db } from '@/lib/db'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, apiOk, withApiAuth } from '@/lib/with-api-auth'
import { appLocale } from '@/features/condition-map/Lib/checkinAccess.server'
import { loadAppMap } from '@/features/condition-map/Lib/checkin.server'
import { BODY_TYPES } from '@/features/condition-map/Lib/drawingTypes'
import { inspectionMapFor } from '@/features/inspections/Lib/techInspection.server'

type Params = { params: Promise<{ id: string; itemId: string }> }

/**
 * The condition map of an inspection's map check, in the shape a job's
 * check-in has it: the drawing, the kinds of damage and every mark. `?body=`
 * draws another body type for a look before choosing it.
 */
export async function GET(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, itemId } = await params
      const map = await inspectionMapFor(ctx, id, itemId)
      if (!map) return apiError(404, 'not_found', 'That check is not on your list.')
      return apiOk(
        await loadAppMap(
          ctx.organizationId,
          map.vehicle,
          map.scope,
          await appLocale(request, ctx.organizationId),
          { body: new URL(request.url).searchParams.get('body') }
        )
      )
    },
    {
      requireTechnician: true,
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SERVICES }],
      rateLimit: { limit: 60, windowMs: 60_000 },
    }
  )
}

const patchSchema = z.object({ bodyType: z.enum(BODY_TYPES) })

/** The drawing the vehicle is marked on, for this map and the vehicle's others. */
export async function PATCH(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, itemId } = await params
      const map = await inspectionMapFor(ctx, id, itemId)
      if (!map) return apiError(404, 'not_found', 'That check is not on your list.')
      const parsed = patchSchema.safeParse(await request.json().catch(() => null))
      if (!parsed.success) return apiError(400, 'invalid_request', 'Send a body type.')
      await db.vehicle.updateMany({
        where: { id: map.vehicle.id, organizationId: ctx.organizationId },
        data: { bodyType: parsed.data.bodyType },
      })
      return apiOk({ bodyType: parsed.data.bodyType })
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
