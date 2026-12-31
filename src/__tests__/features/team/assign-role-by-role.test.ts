/**
 * Who may change what somebody else is. An admin was told to give people a
 * role and had nothing to do it with; now the menu is theirs too. What stays
 * with the owner is making somebody an admin or taking it away, and a role
 * with "Full access" is an admin under another name.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import settings from '../../../../messages/en/settings.json'
import { EVERYBODY, PEOPLE, type Person } from '../../helpers/roles'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string, values?: { name: string }) =>
    key === 'roleNameTaken'
      ? settings.team.roleNameTaken.replace('{name}', values?.name ?? '')
      : key,
}))
vi.mock('next/headers', () => ({ headers: vi.fn(), cookies: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAudit: async () => undefined }))
vi.mock('@/lib/reauth.server', async () => {
  const { z } = await import('zod')
  return { reauthInputSchema: z.object({}), verifyReauth: vi.fn() }
})
vi.mock('@/lib/delete-user-data', () => ({ deleteOrganizationWithData: vi.fn() }))
vi.mock('@/features/team/Lib/technicianStanding', () => ({ setTechnicianStanding: vi.fn() }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    organization: { findUnique: vi.fn() },
    organizationMember: { findFirst: vi.fn(), update: vi.fn() },
    role: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
}))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { deleteOrganizationWithData } from '@/lib/delete-user-data'
import { assignRole } from '@/features/team/Actions/assignRole'
import { createRole } from '@/features/team/Actions/createRole'
import { updateRole } from '@/features/team/Actions/updateRole'
import { deleteWorkshop } from '@/features/team/Actions/deleteWorkshop'
import { updateMemberRole } from '@/features/team/Actions/teamActions'

const CALLER = 'user-caller'
const ROLES: Record<string, { id: string; name: string; isAdmin: boolean }> = {
  desk: { id: 'desk', name: 'Front desk', isAdmin: false },
  full: { id: 'full', name: 'Manager', isAdmin: true },
}

type Target = { userId: string; role: string; customRole: { isAdmin: boolean } | null }
const COLLEAGUE: Target = { userId: 'user-x', role: 'member', customRole: null }

/** The caller, and the person whose role they want to change. */
function scene(caller: Person, target: Target = COLLEAGUE) {
  vi.mocked(getCachedMembership).mockResolvedValue(PEOPLE[caller] as never)
  vi.mocked(db.organizationMember.findFirst).mockImplementation((async (args: {
    where: { id?: string; userId?: string }
  }) =>
    args.where.userId === CALLER
      ? { id: 'mem-caller', ...PEOPLE[caller], userId: CALLER }
      : { id: 'mem-x', organizationId: 'org-1', ...target }) as never)
}

const give = async (roleId: string | null, role: 'admin' | 'member' = 'member') =>
  (await assignRole({ memberId: 'mem-x', role, roleId })).success

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getCachedSession).mockResolvedValue({ user: { id: CALLER } } as never)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
  vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Bergen Auto' } as never)
  vi.mocked(db.role.findFirst).mockImplementation((async (args: {
    where: { id?: string | { not: string }; name?: string }
  }) => {
    const { id, name } = args.where
    if (typeof id === 'string') return ROLES[id] ?? null
    return Object.values(ROLES).find((role) => role.name === name && role.id !== id?.not) ?? null
  }) as never)
})

describe('giving a colleague an ordinary role', () => {
  it.each(EVERYBODY)('%s', async (person) => {
    scene(person)
    const may = ['owner', 'admin', 'custom full access'].includes(person)
    expect(await give('desk')).toBe(may)
    expect(await give(null)).toBe(may)
    expect(db.organizationMember.update).toHaveBeenCalledTimes(may ? 2 : 0)
  })
})

describe('making somebody an admin, or unmaking one', () => {
  it.each(EVERYBODY)('%s', async (person) => {
    const may = person === 'owner'
    scene(person)
    expect(await give(null, 'admin')).toBe(may)
    expect(await give('full')).toBe(may)

    scene(person, { ...COLLEAGUE, role: 'admin' })
    expect(await give('desk')).toBe(may)

    scene(person, { ...COLLEAGUE, customRole: { isAdmin: true } })
    expect(await give('desk')).toBe(may)
    expect(await give(null)).toBe(may)
  })
})

describe('the owner, and oneself', () => {
  it.each(EVERYBODY)('%s changes neither', async (person) => {
    scene(person, { ...COLLEAGUE, role: 'owner' })
    expect(await give('desk')).toBe(false)
    scene(person, { ...COLLEAGUE, userId: CALLER })
    expect(await give('desk')).toBe(false)
    expect(db.organizationMember.update).not.toHaveBeenCalled()
  })
})

describe('what stays with the owner by name', () => {
  it.each(EVERYBODY)('%s', async (person) => {
    scene(person)
    const may = person === 'owner'
    expect((await deleteWorkshop({ confirmName: 'Bergen Auto' })).success || may).toBe(may)
    expect(vi.mocked(deleteOrganizationWithData).mock.calls.length).toBe(may ? 1 : 0)
    expect((await updateMemberRole({ memberId: 'mem-x', role: 'admin' })).success).toBe(may)
  })
})

describe('a role name that is taken', () => {
  const role = (name: string) => ({ name, isAdmin: false, permissions: [] })

  it('is said by name, and nothing is saved', async () => {
    scene('owner')
    const result = await createRole(role('Front desk'))
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/Front desk/)
    expect(result.error).not.toMatch(/something went wrong/i)
    expect(db.role.create).not.toHaveBeenCalled()

    const renamed = await updateRole({ roleId: 'full', ...role('Front desk') })
    expect(renamed.error).toMatch(/Front desk/)
    expect(db.role.update).not.toHaveBeenCalled()
  })
})
