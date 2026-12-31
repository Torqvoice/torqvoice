'use server'

import { z } from 'zod'
import { lastRunningNumber } from '@/lib/job-number'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'

const inputSchema = z.object({ format: z.string().max(200) })

/**
 * The last running number given out in a number format, asked for as the
 * settings are saved: the format may just have been changed, and a job may
 * have taken a number since the page was opened.
 */
export async function getLastInvoiceNumber(input: unknown) {
  return withAuth(
    async ({ organizationId }) => {
      const { format } = inputSchema.parse(input)
      const last = await lastRunningNumber(organizationId, format)
      return { last: last === null ? null : String(last) }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SETTINGS },
      ],
    }
  )
}
