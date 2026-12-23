import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { checkinMap, resolveEarlierMark } from '@/features/condition-map/Lib/appMarks.server'
import { checkinJobFor } from '@/features/condition-map/Lib/checkinAccess.server'

type Params = { params: Promise<{ id: string; markId: string }> }

/**
 * `{ resolved }`: an earlier visit's mark cleared as gone, or taken back.
 */
export async function POST(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, markId } = await params
      const job = await checkinJobFor(ctx, id)
      if (!job) return apiError(404, 'not_found', 'That job is not on your list.')
      return resolveEarlierMark(request, ctx, checkinMap(ctx, job), markId)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
