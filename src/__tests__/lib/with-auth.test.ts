import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ZodError } from 'zod'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'

// Hoisted mocks
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  db: {
    user: {
      findUnique: vi.fn(),
    },
  },
}))

import { withAuth } from '@/lib/with-auth'
import { getCachedSession, getCachedMembership } from '@/lib/cached-session'
import { db } from '@/lib/db'

const mockGetCachedSession = vi.mocked(getCachedSession)
const mockGetCachedMembership = vi.mocked(getCachedMembership)
const mockFindUnique = vi.mocked(db.user.findUnique)

const SESSION = { user: { id: 'user-1', email: 'user@example.com' } }
const MEMBERSHIP = {
  organizationId: 'org-1',
  role: 'member',
  roleId: null,
  customRole: null,
}

beforeEach(() => {
  vi.resetAllMocks()
})

const NO_WORKSHOP =
  'Your account is not part of a workshop yet. Ask the owner or an admin to invite you.'

describe('withAuth', () => {
  it('says you are signed out when there is no session', async () => {
    mockGetCachedSession.mockResolvedValue(null)
    const result = await withAuth(async () => 'ok')
    expect(result).toEqual({
      success: false,
      error: 'You have been signed out. Sign in again to go on.',
      signedOut: true,
    })
  })

  it('says you are in no workshop when user has no membership and is not super admin', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue(null)
    const result = await withAuth(async () => 'ok')
    expect(result).toEqual({ success: false, error: NO_WORKSHOP })
  })

  it('super admin with no membership is in no workshop either', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: true } as any)
    mockGetCachedMembership.mockResolvedValue(null)
    const result = await withAuth(async (ctx) => ctx)
    expect(result).toEqual({ success: false, error: NO_WORKSHOP })
  })

  it('regular member with no required permissions — action runs', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue(MEMBERSHIP as any)
    const result = await withAuth(async (ctx) => ctx)
    expect(result.success).toBe(true)
    expect((result.data as any).organizationId).toBe('org-1')
  })

  it('member with no custom role is denied when permissions are required', async () => {
    // The bug this covers: withAuth skipped the check entirely for a member
    // with no role, so the account was unrestricted while the settings screen
    // said "No custom role means read-only access."
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue(MEMBERSHIP as any)
    const result = await withAuth(async () => 'ok', {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
    })
    expect(result).toEqual({
      success: false,
      error: 'Your role does not let you do this. Ask the owner or an admin at your workshop.',
      forbidden: true,
    })
  })

  it('owner bypasses permission check', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue({ ...MEMBERSHIP, role: 'owner' } as any)
    const result = await withAuth(async (ctx) => ctx, {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
    })
    expect(result.success).toBe(true)
  })

  it('admin bypasses permission check', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue({ ...MEMBERSHIP, role: 'admin' } as any)
    const result = await withAuth(async (ctx) => ctx, {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
    })
    expect(result.success).toBe(true)
  })

  it('custom role user with isAdmin=true bypasses permission check', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue({
      ...MEMBERSHIP,
      roleId: 'role-1',
      customRole: { isAdmin: true, permissions: [] },
    } as any)
    const result = await withAuth(async (ctx) => ctx, {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
    })
    expect(result.success).toBe(true)
  })

  it('custom role user with correct permissions — passes', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue({
      ...MEMBERSHIP,
      roleId: 'role-1',
      customRole: {
        isAdmin: false,
        permissions: [{ action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS }],
      },
    } as any)
    const result = await withAuth(async (ctx) => ctx, {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
    })
    expect(result.success).toBe(true)
  })

  it('custom role user missing required permissions — is refused', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue({
      ...MEMBERSHIP,
      roleId: 'role-1',
      customRole: {
        isAdmin: false,
        permissions: [{ action: PermissionAction.READ, subject: PermissionSubject.QUOTES }],
      },
    } as any)
    const result = await withAuth(async () => 'ok', {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
    })
    expect(result).toEqual({
      success: false,
      error: 'Your role does not let you do this. Ask the owner or an admin at your workshop.',
      forbidden: true,
    })
  })

  it('super admin with membership bypasses all permission checks', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: true } as any)
    mockGetCachedMembership.mockResolvedValue(MEMBERSHIP as any)
    const result = await withAuth(async (ctx) => ctx, {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
    })
    expect(result.success).toBe(true)
    expect((result.data as any).isSuperAdmin).toBe(true)
    expect((result.data as any).organizationId).toBe('org-1')
  })

  it('action throwing ZodError returns formatted field errors', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue(MEMBERSHIP as any)

    const zodErr = new ZodError([
      {
        code: 'too_small',
        path: ['email'],
        message: 'Required',
        minimum: 1,
        origin: 'string',
        inclusive: true,
      },
    ])
    const result = await withAuth(async () => {
      throw zodErr
    })
    expect(result.success).toBe(false)
    expect(result.error).toContain('email')
    expect(result.error).toContain('Required')
    // And for the form, the field and what is wrong with it, to say in words.
    expect(result.fieldErrors).toEqual([{ field: 'email', issue: 'required' }])
  })

  it('action throwing a generic Error returns the error message', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue(MEMBERSHIP as any)
    const result = await withAuth(async () => {
      throw new Error('something went wrong')
    })
    expect(result).toEqual({ success: false, error: 'something went wrong' })
  })

  it('action throwing a database error returns a plain message, not the query', async () => {
    mockGetCachedSession.mockResolvedValue(SESSION as any)
    mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
    mockGetCachedMembership.mockResolvedValue(MEMBERSHIP as any)
    const result = await withAuth(async () => {
      throw Object.assign(
        new Error(
          'Invalid `prisma.vehicle.findMany()` invocation in /workspace/.next/server/chunk.js: Value out of range for the type: value "4791234567" is out of range for type integer'
        ),
        { name: 'PrismaClientUnknownRequestError' }
      )
    })
    expect(result).toEqual({
      success: false,
      error: 'Something went wrong. Please try again.',
    })
  })

  describe('an action any one of two rights opens', () => {
    const as = (permissions: Array<{ action: string; subject: string }>) => {
      mockGetCachedSession.mockResolvedValue(SESSION as any)
      mockFindUnique.mockResolvedValue({ isSuperAdmin: false } as any)
      mockGetCachedMembership.mockResolvedValue({
        ...MEMBERSHIP,
        roleId: 'role-1',
        customRole: { isAdmin: false, permissions },
      } as any)
    }
    const run = (extra = {}) =>
      withAuth(async () => 'ok', {
        anyPermissions: [
          { action: PermissionAction.CREATE, subject: PermissionSubject.BILLING },
          { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
        ],
        ...extra,
      })

    it('lets in somebody with either one', async () => {
      as([{ action: 'create', subject: 'billing' }])
      expect((await run()).success).toBe(true)
      as([{ action: 'update', subject: 'services' }])
      expect((await run()).success).toBe(true)
    })

    it('refuses somebody with neither, and somebody with no role', async () => {
      as([{ action: 'read', subject: 'services' }])
      expect(await run()).toMatchObject({ success: false, forbidden: true })
      mockGetCachedMembership.mockResolvedValue(MEMBERSHIP as any)
      expect(await run()).toMatchObject({ success: false, forbidden: true })
    })

    it('does not make up for a right that is required', async () => {
      as([{ action: 'update', subject: 'services' }])
      const result = await run({
        requiredPermissions: [
          { action: PermissionAction.DELETE, subject: PermissionSubject.BILLING },
        ],
      })
      expect(result).toMatchObject({ success: false, forbidden: true })
    })
  })
})
