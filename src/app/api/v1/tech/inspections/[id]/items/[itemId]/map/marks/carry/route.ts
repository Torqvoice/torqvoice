import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { carryEarlierMarks } from '@/features/condition-map/Lib/appMarks.server'
import { inspectionMapFor } from '@/features/inspections/Lib/techInspection.server'

type Params = { params: Promise<{ id: string; itemId: string }> }

/**
 * Every mark still open from an earlier visit, confirmed as still there.
 */
export async function POST(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, itemId } = await params
      const map = await inspectionMapFor(ctx, id, itemId)
      if (!map) return apiError(404, 'not_found', 'That check is not on your list.')
      return carryEarlierMarks(request, ctx, map)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
