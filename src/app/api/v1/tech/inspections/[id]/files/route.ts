import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { techInspectionFor } from '@/features/inspections/Lib/techInspection.server'
import { addInspectionFile } from '@/features/inspections/Lib/techInspectionWrites.server'

type Params = { params: Promise<{ id: string }> }

/**
 * A photo or a PDF filed on the inspection as a whole (multipart `file`, an
 * optional `description`, and an `uploadId` that makes sending it again
 * harmless). Open after completion too, as on the desk.
 */
export async function POST(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id } = await params
      const inspection = await techInspectionFor(ctx, id)
      if (!inspection) return apiError(404, 'not_found', 'That inspection is not on your list.')
      return addInspectionFile(request, ctx, inspection)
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
