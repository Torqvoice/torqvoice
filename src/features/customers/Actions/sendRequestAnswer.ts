'use server'

import { z } from 'zod'
import { tellCustomer } from '@/features/messaging/Lib/tellCustomer.server'
import { demoGuard } from '@/lib/demo'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import { loadRequestAnswer } from '../Lib/requestAnswer.server'
import { REQUEST_ANSWER_MAX_LENGTH } from '../Lib/requestAnswerLimit'

const schema = z.object({
  requestId: z.string().min(1),
  text: z.string().trim().min(1).max(REQUEST_ANSWER_MAX_LENGTH),
})

/**
 * Tells the customer that their request was accepted or turned down, in the
 * words the workshop had on screen. Only to the customer's own address or
 * number, looked up here again.
 */
export async function sendRequestAnswer(input: unknown) {
  return withAuth(
    async ({ organizationId }) => {
      demoGuard()
      const { requestId, text } = schema.parse(input)
      const { customer, reach, subject } = await loadRequestAnswer(organizationId, requestId)
      if (!reach) throw new Error('This customer cannot be reached by email or text')
      await tellCustomer(organizationId, reach, {
        customerId: customer.id,
        customerName: customer.name,
        subject,
        body: text,
        relatedEntityType: 'service_request',
        relatedEntityId: requestId,
      })
      return { requestId, customerId: customer.id, customerName: customer.name, ...reach }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.CUSTOMERS },
      ],
      audit: ({ result }) => ({
        action: 'service_request.answer',
        entity: 'ServiceRequest',
        entityId: result.requestId,
        details: { key: 'service_request_answer', params: { name: result.customerName } },
        metadata: { customerId: result.customerId, channel: result.channel },
      }),
    }
  )
}
