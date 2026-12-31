/**
 * A role with "Full admin access" may open everything.
 *
 * The role form hides the list of permissions once "Full admin access" is
 * ticked, so such a role is saved with none. The server actions knew that;
 * the pages read the empty list, and the person was told "No access yet".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const findFirst = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: vi.fn() } } }))
vi.mock('@/lib/db', () => ({ db: { organizationMember: { findFirst } } }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}))

import { resolveMembership } from '@/lib/cached-session'
import {
  hasAllPermissions,
  hasPermission,
  PermissionAction,
  PermissionSubject,
  permissionGroups,
} from '@/lib/permissions'

const everything = permissionGroups.flatMap((group) =>
  group.permissions.map(({ action }) => ({ action, subject: group.subject }))
)

function memberWith(customRole: { isAdmin: boolean; permissions: unknown[] } | null) {
  findFirst.mockResolvedValue({
    organizationId: 'org-1',
    role: 'member',
    roleId: customRole ? 'role-1' : null,
    customRole,
  })
}

beforeEach(() => findFirst.mockReset())

describe('the permissions of a role', () => {
  it('are all of them with full admin access, though none are ticked', async () => {
    memberWith({ isAdmin: true, permissions: [] })
    const membership = await resolveMembership('u1', 'org-1')
    expect(hasAllPermissions(membership?.customRole?.permissions ?? [], everything)).toBe(true)
  })

  it('hold for the workshop a person falls back to as well', async () => {
    memberWith({ isAdmin: true, permissions: [] })
    const membership = await resolveMembership('u1')
    expect(hasAllPermissions(membership?.customRole?.permissions ?? [], everything)).toBe(true)
  })

  it('stay as ticked for any other role', async () => {
    const permissions = [{ action: 'read', subject: 'customers' }]
    memberWith({ isAdmin: false, permissions })
    const membership = await resolveMembership('u1', 'org-1')
    expect(membership?.customRole?.permissions).toEqual(permissions)
    expect(
      hasPermission(membership?.customRole?.permissions ?? [], {
        action: PermissionAction.READ,
        subject: PermissionSubject.SETTINGS,
      })
    ).toBe(false)
  })

  it('are none without a role', async () => {
    memberWith(null)
    expect((await resolveMembership('u1', 'org-1'))?.customRole).toBeNull()
  })
})
