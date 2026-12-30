import 'server-only'

import { db } from '@/lib/db'

/**
 * What the holder of an invitation link may know about it.
 *
 * The token is the only key: nothing here looks an invitation up by address.
 * A token nobody issued, one that a newer mail replaced and one the workshop
 * took back all give the same `unknown`, so guessing learns nothing.
 */
export type InvitationByToken =
  | { state: 'live' | 'expired'; email: string; workshop: string }
  | { state: 'accepted'; email: string }
  | { state: 'unknown' }

export async function invitationByToken(token: string): Promise<InvitationByToken> {
  const invitation = await db.teamInvitation.findUnique({
    where: { token },
    select: {
      email: true,
      status: true,
      expiresAt: true,
      organization: { select: { name: true } },
    },
  })
  if (!invitation) return { state: 'unknown' }
  if (invitation.status === 'accepted') return { state: 'accepted', email: invitation.email }
  if (invitation.status !== 'pending') return { state: 'unknown' }
  return {
    // The same moment acceptInvitation turns it away.
    state: invitation.expiresAt < new Date() ? 'expired' : 'live',
    email: invitation.email,
    workshop: invitation.organization.name,
  }
}
