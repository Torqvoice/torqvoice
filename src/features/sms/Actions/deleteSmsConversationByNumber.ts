'use server'

import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'

/**
 * Removes the texts held under a number that belongs to no customer.
 *
 * Test sends and wrong numbers arrive without a customer, and a thread that
 * cannot be tidied away stays in the inbox forever.
 */
export async function deleteSmsConversationByNumber(phone: string) {
  return withAuth(
    async ({ organizationId }) => {
      const number = phone.trim()
      if (!number) return { deleted: 0 }
      const { count } = await db.smsMessage.deleteMany({
        where: {
          organizationId,
          customerId: null,
          OR: [
            { direction: 'inbound', fromNumber: number },
            { direction: 'outbound', toNumber: number },
          ],
        },
      })
      return { deleted: count }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.DELETE, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}
