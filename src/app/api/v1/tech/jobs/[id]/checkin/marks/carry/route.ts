import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { carryEarlierMarks, checkinMap } from '@/features/condition-map/Lib/appMarks.server'
import { checkinJobFor } from '@/features/condition-map/Lib/checkinAccess.server'

type Params = { params: Promise<{ id: string }> }

/**
 * Every mark still open from an earlier visit, confirmed as still there.
 */
export async function POST(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id } = await params
      const job = await checkinJobFor(ctx, id)
      if (!job) return apiError(404, 'not_found', 'That job is not on your list.')
      return carryEarlierMarks(request, ctx, checkinMap(ctx, job))
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
