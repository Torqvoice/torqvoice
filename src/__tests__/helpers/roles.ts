import { everyPermission } from '@/lib/permissions'
import { MEMBER_PERMISSIONS, TECHNICIAN_PERMISSIONS } from '@/features/team/Lib/technicianRole'

/**
 * The people a workshop has, as their membership reads: the three standings
 * and the roles behind them, down to somebody who was given none.
 */
const member = (
  customRole: { isAdmin: boolean; permissions: readonly { action: string; subject: string }[] },
  roleId = 'role-1'
) => ({ organizationId: 'org-1', role: 'member', roleId, customRole })

export const PEOPLE = {
  owner: { organizationId: 'org-1', role: 'owner', roleId: null, customRole: null },
  admin: { organizationId: 'org-1', role: 'admin', roleId: null, customRole: null },
  // Saved without any, and read back with all of them (cached-session).
  'custom full access': member({ isAdmin: true, permissions: everyPermission() }),
  'standard desk': member({ isAdmin: false, permissions: MEMBER_PERMISSIONS }),
  'standard technician': member({ isAdmin: false, permissions: TECHNICIAN_PERMISSIONS }),
  'view-only': member({
    isAdmin: false,
    permissions: ['dashboard', 'services', 'work_orders', 'vehicles', 'customers', 'inventory'].map(
      (subject) => ({ action: 'read', subject })
    ),
  }),
  'no role': { organizationId: 'org-1', role: 'member', roleId: null, customRole: null },
} as const

export type Person = keyof typeof PEOPLE
export const EVERYBODY = Object.keys(PEOPLE) as Person[]
