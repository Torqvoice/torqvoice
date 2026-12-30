import { hasPermission, PermissionAction, PermissionSubject } from '@/lib/permissions'
import { isWorkshopAdmin } from '@/lib/workshop-admin'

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

/**
 * Settings rights, because what the designer edits is the sheet every
 * customer of the workshop receives. `role` is the one the layout data
 * reports, where a super admin is 'super_admin'.
 */
export function mayUseDesigner(
  role: string,
  membership: Pick<DesignerMembership, 'roleId' | 'customRole'> | null | undefined
): boolean {
  if (isWorkshopAdmin(role, membership)) return true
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
  if (isWorkshopAdmin(role, membership)) return true
  return hasPermission(membership?.customRole?.permissions ?? [], {
    action: PermissionAction.READ,
    subject: READ_SUBJECT[type],
  })
}
