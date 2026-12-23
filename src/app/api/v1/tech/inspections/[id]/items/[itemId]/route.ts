import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { techInspectionFor } from '@/features/inspections/Lib/techInspection.server'
import { saveCheck } from '@/features/inspections/Lib/techInspectionWrites.server'

type Params = { params: Promise<{ id: string; itemId: string }> }

/**
 * One check: any of `condition`, `notes`, `measuredValue` and `textValue`, and
 * only what is named is changed. A completed inspection answers 409 with
 * `details.reason` `completed`.
 */
export async function PATCH(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, itemId } = await params
      const inspection = await techInspectionFor(ctx, id)
      if (!inspection) return apiError(404, 'not_found', 'That inspection is not on your list.')
      return saveCheck(request, inspection, itemId)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
      rateLimit: { limit: 60, windowMs: 60_000 },
    }
  )
}
