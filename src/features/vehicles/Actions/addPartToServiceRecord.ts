'use server'

import { revalidatePath } from 'next/cache'
import { logAudit } from '@/lib/audit'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import { onInventoryChanged } from '@/features/inventory/Lib/onInventoryChanged'
import { addPart, type AddPartInput } from '../Lib/addPart'

/**
 * Web-side wrapper. The work itself lives in `../Lib/addPart` so the
 * technician API adds parts the same way, stock movements included.
 */
export async function addPartToServiceRecord(input: AddPartInput) {
  return withAuth(
    async ({ userId, organizationId }) => {
      const { part, vehicleId, ref } = await addPart({ organizationId, userId, input })

      revalidatePath(
        vehicleId
          ? `/vehicles/${vehicleId}/service/${input.serviceRecordId}`
          : `/sales/${input.serviceRecordId}`
      )
      if (input.inventoryPartId) await onInventoryChanged(organizationId)

      // Here rather than as withAuth's `audit`: what the page gets back is the
      // part, which does not carry the work order's number.
      void logAudit(
        { userId, organizationId },
        {
          action: 'service.update',
          entity: 'ServiceRecord',
          entityId: input.serviceRecordId,
          details: { key: 'service_update', params: { ref } },
          metadata: { serviceRecordId: input.serviceRecordId, partId: part.id },
        }
      )

      return part
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}
