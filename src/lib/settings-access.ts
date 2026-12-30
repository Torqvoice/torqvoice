import { getCachedMembership } from '@/lib/cached-session'
import { hasPermission, PermissionAction, PermissionSubject } from '@/lib/permissions'
import { isWorkshopAdmin } from '@/lib/workshop-admin'

/**
 * What this user may do with the workshop's settings, by the rule every
 * settings page follows: the layout around them, and pages elsewhere that
 * decide whether to offer a shortcut into settings at all.
 *
 * Owners, admins, super admins and a "Full access" role may do both. A member
 * with a custom role needs READ on settings to open the pages and UPDATE to
 * save. A member with no custom role is let through here and stopped before
 * it: the app layout shows them "No access yet" instead of any page.
 */
export async function settingsAccess(
  userId: string,
  role: string | null | undefined
): Promise<{ canRead: boolean; canEdit: boolean }> {
  if (isWorkshopAdmin(role, null)) return { canRead: true, canEdit: true }
  if (!userId) return { canRead: false, canEdit: false }

  const membership = await getCachedMembership(userId)
  if (!membership?.roleId || isWorkshopAdmin(role, membership)) {
    return { canRead: true, canEdit: true }
  }

  const permissions = membership.customRole?.permissions ?? []
  const may = (action: PermissionAction) =>
    hasPermission(permissions, { action, subject: PermissionSubject.SETTINGS })
  return { canRead: may(PermissionAction.READ), canEdit: may(PermissionAction.UPDATE) }
}

/**
 * Whether this user may change workshop settings. Pointing a technician at a
 * page that will redirect them is worse than not offering the link: it reads
 * as the app being broken rather than as a permission they do not have.
 */
export async function canEditSettings(
  userId: string,
  role: string | null | undefined
): Promise<boolean> {
  return (await settingsAccess(userId, role)).canEdit
}

/**
 * Whether a link into a settings page lands there for this user, ready to
 * change what it points at. The settings pages need READ to open at all and
 * UPDATE to save; a role can hold UPDATE without READ, and is then better off
 * with no link.
 */
export async function canOpenAndEditSettings(
  userId: string,
  role: string | null | undefined
): Promise<boolean> {
  const { canRead, canEdit } = await settingsAccess(userId, role)
  return canRead && canEdit
}
