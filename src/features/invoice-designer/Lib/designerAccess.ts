import { hasPermission, PermissionAction, PermissionSubject } from '@/lib/permissions'

/**
 * Who may open the designer, in one place: the designer's own layout asks,
 * and so does every page that offers a way into it.
 */

/** The membership as lib/cached-session reads it. */
export interface DesignerMembership {
  role: string
  roleId: string | null
  customRole: {
    isAdmin: boolean
    permissions: { action: string; subject: string }[]
  } | null
}

/** The documents the designer can open with a real record on the canvas. */
export type DesignerRecordType = 'invoice' | 'quote' | 'certificate'

const READ_SUBJECT: Record<DesignerRecordType, PermissionSubject> = {
  invoice: PermissionSubject.SERVICES,
  quote: PermissionSubject.QUOTES,
  certificate: PermissionSubject.INSPECTIONS,
}

function isOwnerOrAdmin(role: string): boolean {
  return role === 'owner' || role === 'admin' || role === 'super_admin'
}

/**
 * Settings rights, because what the designer edits is the sheet every
 * customer of the workshop receives. `role` is the one the layout data
 * reports, where a super admin is 'super_admin'.
 */
export function mayUseDesigner(
  role: string,
  membership: Pick<DesignerMembership, 'roleId' | 'customRole'> | null | undefined
): boolean {
  if (isOwnerOrAdmin(role)) return true
  // A member with no custom role gets in, as on the settings pages; what they
  // may save there is withAuth's to say.
  if (!membership?.roleId) return true
  return hasPermission(membership.customRole?.permissions ?? [], {
    action: PermissionAction.UPDATE,
    subject: PermissionSubject.SETTINGS,
  })
}

/**
 * Whether they may read the document itself, which is another right than
 * designing it. Answered as withAuth does: no custom role is no permissions,
 * because the record is read without an action in between.
 */
export function mayReadDesignerRecord(
  role: string,
  membership: Pick<DesignerMembership, 'customRole'> | null | undefined,
  type: DesignerRecordType
): boolean {
  if (isOwnerOrAdmin(role) || membership?.customRole?.isAdmin) return true
  return hasPermission(membership?.customRole?.permissions ?? [], {
    action: PermissionAction.READ,
    subject: READ_SUBJECT[type],
  })
}

/** The right withAuth calls isAdmin, which changing a locked invoice's look asks for. */
export function isWorkshopAdmin(
  role: string,
  membership: Pick<DesignerMembership, 'customRole'> | null | undefined
): boolean {
  return isOwnerOrAdmin(role) || membership?.customRole?.isAdmin === true
}
