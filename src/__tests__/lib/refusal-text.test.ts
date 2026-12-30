/**
 * A refusal is read by the person it stops, so it is in their language. What
 * a screen acts on is the `forbidden` flag, which is the same in every one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import nb from '../../../messages/nb/common.json'

vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => {
    expect(namespace).toBe('common.errors')
    return (key: keyof typeof nb.errors) => nb.errors[key]
  },
}))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ db: { user: { findUnique: vi.fn() } } }))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import { PEOPLE } from '../helpers/roles'

beforeEach(() => {
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
})

describe('a refusal for somebody who reads Norwegian', () => {
  it('is in Norwegian when the role stops it, and flagged', async () => {
    vi.mocked(getCachedSession).mockResolvedValue({ user: { id: 'user-1' } } as never)
    vi.mocked(getCachedMembership).mockResolvedValue(PEOPLE['view-only'] as never)
    const result = await withAuth(async () => 'ok', {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    })
    expect(result).toEqual({ success: false, error: nb.errors.forbidden, forbidden: true })
  })

  it('is in Norwegian when they are signed out, and not flagged as the role', async () => {
    vi.mocked(getCachedSession).mockResolvedValue(null as never)
    expect(await withAuth(async () => 'ok')).toEqual({
      success: false,
      error: nb.errors.signedOut,
      signedOut: true,
    })
  })
})
