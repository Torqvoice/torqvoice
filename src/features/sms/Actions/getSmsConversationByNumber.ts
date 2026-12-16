'use server'

import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'

/**
 * The texts held under a number that belongs to no customer yet, newest last,
 * a page at a time from the newest; `nextCursor` asks for the page before.
 *
 * The inbox lists such a number as its own thread; without this the workshop
 * saw that someone had written but not what they wrote.
 */
export async function getSmsConversationByNumber(phone: string, cursor?: string, limit = 50) {
  return withAuth(
    async ({ organizationId }) => {
      const number = phone.trim()
      if (!number) return { messages: [], nextCursor: null }
      const take = Math.min(Math.max(limit, 1), 200)
      const messages = await db.smsMessage.findMany({
        where: {
          organizationId,
          customerId: null,
          OR: [
            { direction: 'inbound', fromNumber: number },
            { direction: 'outbound', toNumber: number },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: take + 1,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, direction: true, body: true, status: true, createdAt: true },
      })
      const hasMore = messages.length > take
      const page = hasMore ? messages.slice(0, take) : messages
      return {
        messages: page.reverse(),
        nextCursor: hasMore ? (page[0]?.id ?? null) : null,
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}
