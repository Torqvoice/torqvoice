import { logAudit } from '@/lib/audit'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiError, apiOk, withApiAuth } from '@/lib/with-api-auth'
import {
  InspectionBlockedError,
  finishInspection,
} from '@/features/inspections/Lib/completeInspection.server'
import {
  inspectionSummaries,
  techInspectionFor,
} from '@/features/inspections/Lib/techInspection.server'

/**
 * Finishes the inspection, as the web's Complete does: the same checks are
 * asked for, and the same inspector, design and signature are kept on the
 * certificate. Checks still outstanding answer 409 `checks_outstanding` with
 * `details.blockers` ([{ id, label, reason }], reason `missing-grade` or
 * `missing-photo`), so the app can lead to each. Sent twice, it is finished
 * once.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { id } = await params
      const inspection = await techInspectionFor(ctx, id)
      if (!inspection) return apiError(404, 'not_found', 'That inspection is not on your list.')

      if (inspection.status !== 'completed') {
        try {
          await finishInspection(ctx.organizationId, ctx.userId, inspection.id)
        } catch (err) {
          if (err instanceof InspectionBlockedError) {
            return apiError(409, 'checks_outstanding', err.message, { blockers: err.blockers })
          }
          throw err
        }
        await logAudit(ctx, {
          action: 'inspection.complete',
          entity: 'Inspection',
          entityId: inspection.id,
          details: { key: 'inspection_complete', params: { id: inspection.id } },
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
