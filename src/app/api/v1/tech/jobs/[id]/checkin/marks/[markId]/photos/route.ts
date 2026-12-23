import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import {
  addPhotoToMark,
  checkinMap,
  removePhotoFromMark,
} from '@/features/condition-map/Lib/appMarks.server'
import { checkinJobFor } from '@/features/condition-map/Lib/checkinAccess.server'

type Params = { params: Promise<{ id: string; markId: string }> }

/**
 * Close-ups of the damage a mark records: one photo a POST, and `?url=` names
 * the one a DELETE takes off.
 */
export async function POST(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, markId } = await params
      const job = await checkinJobFor(ctx, id)
      if (!job) return apiError(404, 'not_found', 'That job is not on your list.')
      return addPhotoToMark(request, ctx, checkinMap(ctx, job), markId)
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

export async function DELETE(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, markId } = await params
      const job = await checkinJobFor(ctx, id)
      if (!job) return apiError(404, 'not_found', 'That job is not on your list.')
      return removePhotoFromMark(request, ctx, checkinMap(ctx, job), markId)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
