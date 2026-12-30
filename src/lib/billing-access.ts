import { getCachedMembership } from '@/lib/cached-session'
import {
  hasPermission,
  PermissionAction,
  type PermissionInput,
  PermissionSubject,
} from '@/lib/permissions'
import type { AuthContext } from '@/lib/with-auth'

/**
 * Either right records a payment. Whoever may change a job can already mark
 * its invoice paid, so they may also write down how much came in and how; a
 * bookkeeper who may not touch the job records payments through billing.
 * Deleting and refunding payments and accepting less than the invoice says ask
 * for more, and do not use this list.
 */
export const RECORD_PAYMENT_PERMISSIONS: PermissionInput[] = [
  { action: PermissionAction.CREATE, subject: PermissionSubject.BILLING },
  { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
]

/**
 * Whether this person may record a payment on a job. The answer `withAuth`
 * gives `createPayment`, asked ahead of time so a page does not offer a
 * button that would be refused.
 *
 * As in `withAuth`: super admins, owners, admins and custom roles marked as
 * admin always pass. Everyone else needs one of RECORD_PAYMENT_PERMISSIONS
 * from their custom role, and a member with no custom role has no permissions.
 */
export async function canTakePayments(
  context: Pick<AuthContext, 'userId' | 'isAdmin'> | null | undefined
): Promise<boolean> {
  if (!context) return false
  if (context.isAdmin) return true

  const membership = await getCachedMembership(context.userId)
  const granted = membership?.customRole?.permissions ?? []
  return RECORD_PAYMENT_PERMISSIONS.some((permission) => hasPermission(granted, permission))
}
