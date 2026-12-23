import { logAudit } from '@/lib/audit'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, apiOk, withApiAuth } from '@/lib/with-api-auth'
import { takeUpInspection } from '@/features/inspections/Lib/completeInspection.server'
import {
  inspectionSummaries,
  techInspectionFor,
} from '@/features/inspections/Lib/techInspection.server'

/** Takes a completed inspection up again to correct it, as the web's Reopen does. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id } = await params
      const inspection = await techInspectionFor(ctx, id)
      if (!inspection) return apiError(404, 'not_found', 'That inspection is not on your list.')

      if (inspection.status === 'completed') {
        await takeUpInspection(ctx.organizationId, inspection.id)
        await logAudit(ctx, {
          action: 'inspection.reopen',
          entity: 'Inspection',
          entityId: inspection.id,
          details: { key: 'inspection_reopen', params: { id: inspection.id } },
          metadata: { inspectionId: inspection.id, via: 'tech-inspection' },
        })
      }
      const summaries = await inspectionSummaries(ctx.organizationId, [inspection.id])
      return apiOk({ inspection: summaries.get(inspection.id) ?? null })
    },
    {
      requireTechnician: true,
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
