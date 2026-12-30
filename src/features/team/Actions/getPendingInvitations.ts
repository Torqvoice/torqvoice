'use server'

import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { pendingInvitationSelect } from '../Lib/invitationRules'

export async function getPendingInvitations() {
  return withAuth(
    async ({ organizationId }) => {
      const invitations = await db.teamInvitation.findMany({
        where: { organizationId, status: 'pending' },
        orderBy: { createdAt: 'desc' },
        select: pendingInvitationSelect,
      })

      // One that ran out stays on the list, marked, with the button that
      // sends it again. It used to vanish on the eighth day, and the desk was
      // left with a colleague who could not get in and nothing that said why.
      // Unless the person got in some other way since: then it is done with.
      const now = new Date()
      const ranOut = invitations.filter((i) => i.expiresAt <= now)
      const joined = new Set<string>()
      if (ranOut.length > 0) {
        const members = await db.organizationMember.findMany({
          where: { organizationId },
          select: { userId: true },
        })
        const users = await db.user.findMany({
          where: { id: { in: members.map((m) => m.userId) } },
          select: { email: true },
        })
        for (const user of users) joined.add(user.email.toLowerCase())
      }

      return invitations
        .map((i) => ({ ...i, expired: i.expiresAt <= now }))
        .filter((i) => !(i.expired && joined.has(i.email.toLowerCase())))
    },
    {
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SETTINGS }],
    }
  )
}
