import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { techInspectionFor } from '@/features/inspections/Lib/techInspection.server'
import { removeInspectionFile } from '@/features/inspections/Lib/techInspectionWrites.server'

type Params = { params: Promise<{ id: string; fileId: string }> }

/**
 * Takes a file off the inspection.
 */
export async function DELETE(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, fileId } = await params
      const inspection = await techInspectionFor(ctx, id)
      if (!inspection) return apiError(404, 'not_found', 'That inspection is not on your list.')
      return removeInspectionFile(ctx, inspection, fileId)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
