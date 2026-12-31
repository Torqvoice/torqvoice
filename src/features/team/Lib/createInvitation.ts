import { randomUUID } from 'crypto'
import { loadEmailMessages } from '@/features/email/Lib/emailMessages.server'
import { templateFromWords } from '@/features/email/Lib/emailPresets'
import { resolveEmailTemplate } from '@/features/email/Lib/resolveEmailTemplate'
import { sendTemplatedMail } from '@/features/email/Lib/sendTemplatedMail'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { db } from '@/lib/db'
import { sameEmail } from '@/lib/email-address'
import { customRoleName } from './customRoleName'
import { INVITATION_ERRORS, invitationMailError } from './invitationErrors'
import type { InvitableRole } from './invitationRules'
import { invitePath } from './invitePath'

export type CreateInvitationInput = {
  organizationId: string
  organizationName: string
  invitedById: string
  email: string
  role: InvitableRole
  roleId?: string
}

/**
 * Records a pending invitation and mails the sign-up link to the invitee.
 *
 * Shared by `sendInvitation` and `inviteMember` so that adding a person who
 * has no account yet behaves the same whichever action the client reached
 * for. Throws with a message fit for the caller's screen; the invitation row
 * is removed again if the mail cannot go out, so a retry is not blocked by
 * the unique constraint.
 */
export async function createAndSendInvitation(input: CreateInvitationInput) {
  const { organizationId, organizationName, invitedById, email, role, roleId } = input

  const existing = await db.teamInvitation.findFirst({
    where: {
      email: sameEmail(email),
      organizationId,
      status: 'pending',
      expiresAt: { gt: new Date() },
    },
  })
  if (existing) throw new Error(INVITATION_ERRORS.alreadyInvited)

  // Remove any stale (cancelled/accepted/expired) invitations so the unique
  // constraint doesn't block re-invites. One that ran out is still `pending`
  // in the table; it opens nothing, so it must not stand in the way either.
  await db.teamInvitation.deleteMany({
    where: {
      email: sameEmail(email),
      organizationId,
      OR: [{ status: { not: 'pending' } }, { expiresAt: { lte: new Date() } }],
    },
  })

  const roleLabel = (await customRoleName(organizationId, roleId)) ?? role

  const token = randomUUID()
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

  const invitation = await db.teamInvitation.create({
    data: {
      email,
      role,
      token,
      expiresAt,
      organizationId,
      invitedById,
      roleId,
    },
  })

  try {
    await sendInvitationMail({
      organizationId,
      organizationName,
      email,
      roleLabel,
      token,
      invitedById,
      expiresAt,
    })
  } catch (error) {
    // Roll back the invitation record so the admin can retry.
    await db.teamInvitation.delete({ where: { id: invitation.id } })
    throw invitationMailError(error)
  }

  return { invitation, roleLabel }
}

export type InvitationMailInput = {
  organizationId: string
  organizationName: string
  email: string
  roleLabel: string
  token: string
  /** Whoever is inviting; the template can sign off with their name. */
  invitedById?: string | null
  expiresAt?: Date | null
}

/**
 * The sign-up link, mailed from the workshop's own provider through the
 * workshop's template for invitations, so the wording and look are the
 * workshop's to change like every other mail it sends.
 */
export async function sendInvitationMail(input: InvitationMailInput): Promise<void> {
  const { organizationId, email, roleLabel, token, invitedById, expiresAt } = input
  const inviter = await inviterName(invitedById)

  await sendTemplatedMail(organizationId, {
    kind: 'team_invitation',
    to: email,
    context: {
      inviteLink: `${appUrl()}${invitePath(token)}`,
      role: roleLabel,
      expiresAt: expiresAt ?? null,
      currentUser: inviter,
    },
  })
}

/**
 * The mail to somebody who already has an account and was put on the team at
 * once: there is nothing for them to accept, only a door to walk through.
 *
 * It looks like the workshop's invitation mail, with other words in it and
 * the sign-in page as its link. Not a template of its own in the designer,
 * since the person inviting is not told which of the two mails goes out.
 */
export async function sendAddedToTeamMail(input: {
  organizationId: string
  email: string
  roleLabel: string
  invitedById?: string | null
}): Promise<void> {
  const { organizationId, email, roleLabel, invitedById } = input
  const [inviter, locale] = await Promise.all([
    inviterName(invitedById),
    resolveDocumentLocale(organizationId),
  ])
  const [invitation, messages] = await Promise.all([
    resolveEmailTemplate(organizationId, 'team_invitation', locale),
    loadEmailMessages(locale),
  ])

  await sendTemplatedMail(organizationId, {
    kind: 'team_invitation',
    to: email,
    locale,
    template: {
      ...templateFromWords(
        'team_invitation',
        { ...messages.presets.team_invitation, ...messages.teamAdded },
        messages
      ),
      theme: invitation.theme,
    },
    context: {
      inviteLink: `${appUrl()}/auth/sign-in`,
      role: roleLabel,
      expiresAt: null,
      currentUser: inviter,
    },
  })
}

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

async function inviterName(userId?: string | null): Promise<string | null> {
  if (!userId) return null
  const user = await db.user.findUnique({ where: { id: userId }, select: { name: true } })
  return user?.name ?? null
}
