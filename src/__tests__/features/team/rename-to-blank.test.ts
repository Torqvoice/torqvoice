/**
 * The workshop's name is on every invoice, so it cannot be blank. A few
 * spaces counted as a name, and were saved as an empty one.
 */
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn().mockResolvedValue({ user: { id: 'u1' } }),
  getCachedMembership: vi.fn().mockResolvedValue({ organizationId: 'org-1', role: 'owner' }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn().mockResolvedValue({ isSuperAdmin: false }) },
    organization: { update: vi.fn() },
  },
}))

import { renameOrganization } from '@/features/team/Actions/renameOrganization'
import { db } from '@/lib/db'

beforeEach(() => vi.mocked(db.organization.update).mockClear())

it('refuses a name of nothing but spaces', async () => {
  expect((await renameOrganization({ name: '    ' })).success).toBe(false)
  expect(db.organization.update).not.toHaveBeenCalled()
})

it('saves a name without the spaces around it', async () => {
  expect((await renameOrganization({ name: ' Bergen Auto ' })).success).toBe(true)
  expect(db.organization.update).toHaveBeenCalledWith({
    where: { id: 'org-1' },
    data: { name: 'Bergen Auto' },
  })
})
