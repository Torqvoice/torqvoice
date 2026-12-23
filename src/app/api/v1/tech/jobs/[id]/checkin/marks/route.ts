import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { addMark, checkinMap } from '@/features/condition-map/Lib/appMarks.server'
import { checkinJobFor } from '@/features/condition-map/Lib/checkinAccess.server'

type Params = { params: Promise<{ id: string }> }

/**
 * A mark drawn on the job's condition map from the technician app, recorded on
 * the job's drop-off as the web's Drop-off tab records one, under the same
 * rules (appMarks.server.ts).
 */
export async function POST(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id } = await params
      const job = await checkinJobFor(ctx, id)
      if (!job) return apiError(404, 'not_found', 'That job is not on your list.')
      return addMark(request, ctx, checkinMap(ctx, job))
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
