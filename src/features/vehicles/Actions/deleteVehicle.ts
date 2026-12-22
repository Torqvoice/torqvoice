'use server'

import { db } from '@/lib/db'
import { assertNoInvoicesWentOut } from '@/features/invoices/Lib/wentOutInvoices.server'
import { holdForDelete } from '@/features/vehicles/Lib/holdForDelete.server'
import { returnPartsOfDeletedJobs } from '@/features/inventory/Lib/returnPartsOfDeletedJobs'
import { onInventoryChanged } from '@/features/inventory/Lib/onInventoryChanged'
import { unlinkMeterReadingsOfDeletedJobs } from '@/features/meters/Lib/jobMeterReading.server'
import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { revalidatePath } from 'next/cache'
import { vehicleFileUrls } from '@/lib/files/collect'
import { releaseFiles } from '@/lib/files/manager'
import {
  deleteCustomFieldValuesOf,
  workOrderIdsOfVehicles,
} from '@/features/custom-fields/Lib/deleteCustomFieldValues'

export async function deleteVehicle(vehicleId: string) {
  return withAuth(
    async ({ organizationId, userId }) => {
      // Its files are read while the rows exist and let go once they are gone:
      // this path used to leave every photo of every job on disk.
      const files = await vehicleFileUrls(organizationId, [vehicleId])
      // Its work orders go with it by cascade; their custom field values hang
      // on the work order's id alone and have to be removed by name.
      const workOrderIds = await workOrderIdsOfVehicles(organizationId, [vehicleId])
      const result = await db.$transaction(async (tx) => {
        await holdForDelete(tx, organizationId, { vehicles: { id: vehicleId } })
        // Its jobs go with it, and an invoice that went out keeps its number.
        await assertNoInvoicesWentOut(tx, organizationId, [vehicleId])
        // Readings its jobs took on equipment that has since moved to another
        // vehicle stay in that item's history, at the date they count at now.
        await unlinkMeterReadingsOfDeletedJobs(tx, {
          organizationId,
          jobIds: workOrderIds,
          vehicleId,
        })
        await returnPartsOfDeletedJobs(tx, organizationId, { vehicleId }, userId)
        const deleted = await tx.vehicle.deleteMany({
          where: { id: vehicleId, organizationId },
        })
        await deleteCustomFieldValuesOf(tx, organizationId, 'service_record', workOrderIds)
        // And the vehicle's own.
        await deleteCustomFieldValuesOf(tx, organizationId, 'vehicle', [vehicleId])
        return deleted
      })
      if (result.count === 0) throw new Error('Vehicle not found')
      await releaseFiles(files, { organizationId, reason: 'vehicle deleted' })

      revalidatePath('/')
      revalidatePath('/vehicles')
      // Its jobs' parts went back on the shelf.
      await onInventoryChanged(organizationId)

      return { success: true as const }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.DELETE, subject: PermissionSubject.VEHICLES },
      ],
    }
  )
}
