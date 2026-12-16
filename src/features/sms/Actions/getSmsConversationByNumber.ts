'use server'

import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'

/**
 * The texts held under a number that belongs to no customer yet, newest last.
 *
 * The inbox lists such a number as its own thread; without this the workshop
 * saw that someone had written but not what they wrote.
 */
export async function getSmsConversationByNumber(phone: string, limit = 100) {
  return withAuth(
    async ({ organizationId }) => {
      const number = phone.trim()
      if (!number) return { messages: [] }
      const messages = await db.smsMessage.findMany({
        where: {
          organizationId,
          customerId: null,
          OR: [
            { direction: 'inbound', fromNumber: number },
            { direction: 'outbound', toNumber: number },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 200),
        select: { id: true, direction: true, body: true, status: true, createdAt: true },
      })
      return { messages: messages.reverse() }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}
