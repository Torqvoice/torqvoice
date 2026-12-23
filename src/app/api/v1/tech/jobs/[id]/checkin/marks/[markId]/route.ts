import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { changeMark, checkinMap, removeMark } from '@/features/condition-map/Lib/appMarks.server'
import { checkinJobFor } from '@/features/condition-map/Lib/checkinAccess.server'

type Params = { params: Promise<{ id: string; markId: string }> }

/**
 * Change or remove a mark this job's check-in drew.
 */
export async function PATCH(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, markId } = await params
      const job = await checkinJobFor(ctx, id)
      if (!job) return apiError(404, 'not_found', 'That job is not on your list.')
      return changeMark(request, ctx, checkinMap(ctx, job), markId)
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
      const { id, markId } = await params
      const job = await checkinJobFor(ctx, id)
      if (!job) return apiError(404, 'not_found', 'That job is not on your list.')
      return removeMark(request, ctx, checkinMap(ctx, job), markId)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
