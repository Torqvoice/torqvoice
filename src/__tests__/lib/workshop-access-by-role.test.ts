/**
 * What the screens think a person may do has to be what `withAuth` thinks. A
 * role with "Full access" holds no single permissions, because it needs none,
 * and the pages read that as somebody with no access at all.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVERYBODY, PEOPLE, type Person } from '../helpers/roles'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ db: { user: { findUnique: vi.fn() } } }))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { type GrantedRights, mayWith, PermissionAction, PermissionSubject } from '@/lib/permissions'
import { settingsAccess } from '@/lib/settings-access'
import { withAuth } from '@/lib/with-auth'
import { isWorkshopAdmin } from '@/lib/workshop-admin'

beforeEach(() => {
  vi.mocked(getCachedSession).mockResolvedValue({ user: { id: 'user-1' } } as never)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
})

const actAs = (person: Person) =>
  vi.mocked(getCachedMembership).mockResolvedValue(PEOPLE[person] as never)

describe('the screens and the actions agree', () => {
  it.each(EVERYBODY)('about everything, for: %s', async (person) => {
    actAs(person)
    const { role, customRole } = PEOPLE[person]
    const granted: GrantedRights = isWorkshopAdmin(role, PEOPLE[person])
      ? undefined
      : ((customRole?.permissions as GrantedRights) ?? [])

    for (const subject of Object.values(PermissionSubject)) {
      for (const action of Object.values(PermissionAction)) {
        const server = await withAuth(async () => 'ok', {
          requiredPermissions: [{ action, subject }],
        })
        expect(mayWith(granted, action, subject), `${action} ${subject}`).toBe(server.success)
      }
    }
  })
})

describe('the workshop settings', () => {
  it.each<[Person, boolean]>([
    ['owner', true],
    ['admin', true],
    ['custom full access', true],
    ['standard desk', false],
    ['standard technician', false],
    ['view-only', false],
  ])('%s: %s', async (person, may) => {
    actAs(person)
    expect(await settingsAccess('user-1', PEOPLE[person].role)).toEqual({
      canRead: may,
      canEdit: may,
    })
  })
})
