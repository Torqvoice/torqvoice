import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { resolveEarlierMark } from '@/features/condition-map/Lib/appMarks.server'
import { inspectionMapFor } from '@/features/inspections/Lib/techInspection.server'

type Params = { params: Promise<{ id: string; itemId: string; markId: string }> }

/**
 * `{ resolved }`: an earlier visit's mark cleared as gone, or taken back.
 */
export async function POST(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, itemId, markId } = await params
      const map = await inspectionMapFor(ctx, id, itemId)
      if (!map) return apiError(404, 'not_found', 'That check is not on your list.')
      return resolveEarlierMark(request, ctx, map, markId)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
