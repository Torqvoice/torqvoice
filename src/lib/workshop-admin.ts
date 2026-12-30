/**
 * Whether somebody has the run of the workshop: its owner, an admin, or a
 * custom role ticked "Full access", which holds no single permissions because
 * it needs none. `withAuth` calls this isAdmin.
 *
 * The screens ask here, so they cannot disagree with it. They used to look at
 * the owner, the admins and the single permissions only, and a person whose
 * role was "Full access" signed in to "No access yet".
 *
 * `role` is the one the layout data and the auth context report, where a
 * super admin is 'super_admin'. What only the owner may do (deleting the
 * workshop, deciding who is an admin) asks for the owner by name instead.
 */
export function isWorkshopAdmin(
  role: string | null | undefined,
  membership: { customRole?: { isAdmin?: boolean } | null } | null | undefined
): boolean {
  if (role === 'owner' || role === 'admin' || role === 'super_admin') return true
  return membership?.customRole?.isAdmin === true
}
