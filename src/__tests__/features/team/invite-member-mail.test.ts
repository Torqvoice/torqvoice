/**
 * Adding somebody who already has an account puts them on the team at once.
 * They used to get no mail, while the desk was told an invitation was sent,
 * so both sides waited for the other.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({ user: { id: 'owner-1', email: 'owner@example.com' } })),
  getCachedMembership: vi.fn(async () => ({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
  cookies: vi.fn().mockResolvedValue({ set: vi.fn(), get: vi.fn() }),
}))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'nb' }))
vi.mock('@/features/email/Lib/sendTemplatedMail', () => ({ sendTemplatedMail: vi.fn() }))
vi.mock('@/features/team/Lib/memberSeats', () => ({
  memberSeats: vi.fn(async () => ({ full: false, limit: 5 })),
}))
vi.mock('@/lib/email-verification-policy', () => ({
  emailVerificationRequired: vi.fn(async () => true),
}))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
    appSetting: { findUnique: vi.fn(async () => null) },
    teamInvitation: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async () => ({ id: 'inv-1' })),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    organizationMember: { findFirst: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { db } from '@/lib/db'
import { sendTemplatedMail } from '@/features/email/Lib/sendTemplatedMail'
import { templateText } from '@/features/email/Lib/emailTemplate'
import { inviteMember } from '@/features/team/Actions/teamActions'

const KARI = { email: 'kari@example.com', role: 'member' }

function account(user: { id: string; emailVerified: boolean } | null) {
  vi.mocked(db.user.findFirst).mockResolvedValue(user as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false, name: 'Ola' } as never)
  vi.mocked(sendTemplatedMail).mockResolvedValue({ subject: '' })
  vi.mocked(db.organizationMember.findFirst).mockImplementation((async (args: {
    where: { userId: string }
  }) =>
    args.where.userId === 'owner-1' ? { organization: { name: 'Bergen Auto' } } : null) as never)
})

describe('inviteMember', () => {
  it('mails somebody seated at once that they are in, with the way to sign in', async () => {
    account({ id: 'kari', emailVerified: true })
    const result = await inviteMember(KARI)
    expect(result.success).toBe(true)
    expect(db.organizationMember.create).toHaveBeenCalled()

    const [organizationId, mail] = vi.mocked(sendTemplatedMail).mock.calls[0]
    expect(organizationId).toBe('org-1')
    expect(mail.to).toBe('kari@example.com')
    expect((mail.context as { inviteLink: string }).inviteLink).toMatch(/\/auth\/sign-in$/)
    // In the workshop's language, and without a word about an invitation to accept.
    expect(mail.template?.subject).toBe('Du har nå tilgang til {workshop_name}')
    expect(templateText(mail.template as never)).not.toContain('Godta invitasjonen')
  })

  it('settles an invitation from before they had an account', async () => {
    account({ id: 'kari', emailVerified: true })
    await inviteMember(KARI)
    expect(db.teamInvitation.deleteMany).toHaveBeenCalledWith({
      where: {
        email: { equals: 'kari@example.com', mode: 'insensitive' },
        organizationId: 'org-1',
      },
    })
  })

  it('keeps them on the team when the mail fails, and says it did', async () => {
    account({ id: 'kari', emailVerified: true })
    vi.mocked(sendTemplatedMail).mockRejectedValueOnce(new Error('connection refused'))
    const result = await inviteMember(KARI)
    expect(result).toMatchObject({ success: true, data: { mailNotSent: true } })
    expect(db.organizationMember.create).toHaveBeenCalled()
  })
})
