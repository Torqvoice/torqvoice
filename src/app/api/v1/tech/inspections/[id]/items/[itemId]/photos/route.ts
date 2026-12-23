import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, withApiAuth } from '@/lib/with-api-auth'
import { techInspectionFor } from '@/features/inspections/Lib/techInspection.server'
import {
  addCheckPhoto,
  removeCheckPhoto,
} from '@/features/inspections/Lib/techInspectionWrites.server'

type Params = { params: Promise<{ id: string; itemId: string }> }

/**
 * The photos of one check: one a POST (multipart `file`, and an `uploadId` that
 * makes sending it again harmless), and `?url=` names the one a DELETE takes
 * off.
 */
export async function POST(request: Request, { params }: Params) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id, itemId } = await params
      const inspection = await techInspectionFor(ctx, id)
      if (!inspection) return apiError(404, 'not_found', 'That inspection is not on your list.')
      return addCheckPhoto(request, ctx, inspection, itemId)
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
      const { id, itemId } = await params
      const inspection = await techInspectionFor(ctx, id)
      if (!inspection) return apiError(404, 'not_found', 'That inspection is not on your list.')
      return removeCheckPhoto(request, ctx, inspection, itemId)
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
