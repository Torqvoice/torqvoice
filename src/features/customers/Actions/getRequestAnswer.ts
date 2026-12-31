'use server'

import type { TellChannel } from '@/features/messaging/Lib/tellCustomer.server'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import { loadRequestAnswer } from '../Lib/requestAnswer.server'

export interface RequestAnswer {
  accepted: boolean
  customerName: string
  /** Null when the customer cannot be told by email or text. */
  channel: TellChannel | null
  to: string | null
  text: string
  /** The job's time in the calendar, when the text does not name it. */
  calendarTime: string | null
}

/** The message a customer would get about their answered request, for the workshop to read first. */
export async function getRequestAnswer(requestId: string) {
  return withAuth(
    async ({ organizationId }): Promise<RequestAnswer> => {
      const answer = await loadRequestAnswer(organizationId, requestId)
      return {
        accepted: answer.accepted,
        customerName: answer.customer.name,
        channel: answer.reach?.channel ?? null,
        to: answer.reach?.to ?? null,
        text: answer.text,
        calendarTime: answer.calendarTime,
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.CUSTOMERS },
      ],
    }
  )
}
