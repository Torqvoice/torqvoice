import { db } from '@/lib/db'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { apiOk, withApiAuth } from '@/lib/with-api-auth'
import { appLocale } from '@/features/condition-map/Lib/checkinAccess.server'
import { syncPresetLibrary } from '@/features/inspections/Lib/presetLibrary.server'

/** How far back "the one we always use" is read from. */
const USED_DAYS = 180

/**
 * The checklists an inspection can be started from: the workshop's default
 * first, then the ones it uses most, then the rest by name. The built-in ones
 * are installed on the way, as the web does when its list is opened, so a
 * workshop that never opened that page has them here too.
 */
export async function GET(request: Request) {
  return withApiAuth(
    request,
    async (ctx) => {
      const { organizationId } = ctx
      await syncPresetLibrary(organizationId, ctx.userId, await appLocale(request, organizationId))
      const since = new Date(Date.now() - USED_DAYS * 24 * 60 * 60 * 1000)
      const [templates, uses] = await Promise.all([
        db.inspectionTemplate.findMany({
          where: { organizationId },
          select: {
            id: true,
            name: true,
            description: true,
            isDefault: true,
            severityScale: true,
            country: true,
            sections: { select: { _count: { select: { items: true } } } },
          },
        }),
        db.inspection.groupBy({
          by: ['templateId'],
          where: { organizationId, createdAt: { gte: since } },
          _count: { _all: true },
        }),
      ])
      const used = new Map(uses.map((u) => [u.templateId, u._count._all]))
      const checklists = templates
        .map(({ sections, severityScale, ...t }) => ({
          ...t,
          scale: severityScale === 'basic' ? 'basic' : 'eu',
          sections: sections.length,
          checks: sections.reduce((sum, s) => sum + s._count.items, 0),
          used: used.get(t.id) ?? 0,
        }))
        // One with nothing on it is still being built at the desk.
        .filter((t) => t.checks > 0)
        .sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) ||
            b.used - a.used ||
            a.name.localeCompare(b.name)
        )
      return apiOk({ checklists })
    },
    {
      requireTechnician: true,
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SERVICES }],
    }
  )
}
