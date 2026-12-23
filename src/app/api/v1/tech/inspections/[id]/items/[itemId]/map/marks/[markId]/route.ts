import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { changeMark, removeMark } from '@/features/condition-map/Lib/appMarks.server'
import { inspectionMapFor } from '@/features/inspections/Lib/techInspection.server'

type Params = { params: Promise<{ id: string; itemId: string; markId: string }> }

/**
 * Change or remove a mark drawn on this check.
 */
export async function PATCH(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, itemId, markId } = await params
      const map = await inspectionMapFor(ctx, id, itemId)
      if (!map) return apiError(404, 'not_found', 'That check is not on your list.')
      return changeMark(request, ctx, map, markId)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}

export async function DELETE(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, itemId, markId } = await params
      const map = await inspectionMapFor(ctx, id, itemId)
      if (!map) return apiError(404, 'not_found', 'That check is not on your list.')
      return removeMark(request, ctx, map, markId)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
