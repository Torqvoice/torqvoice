'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { db } from '@/lib/db'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import {
  cleanVehicleCategories,
  VEHICLE_CATEGORIES_LIMIT,
  VEHICLE_CATEGORY_MAX,
} from '../Lib/vehicleCategories'

const inputSchema = z
  .array(z.string().trim().max(VEHICLE_CATEGORY_MAX))
  .max(VEHICLE_CATEGORIES_LIMIT)

/** The workshop's own vehicle categories, in its order. An empty list goes back to the EU's. */
export async function saveVehicleCategories(input: unknown) {
  return withAuth(
    async ({ organizationId, userId }) => {
      const categories = cleanVehicleCategories(inputSchema.parse(input))
      const key = SETTING_KEYS.INSPECTION_VEHICLE_CATEGORIES
      const value = JSON.stringify(categories)
      await db.appSetting.upsert({
        where: { organizationId_key: { organizationId, key } },
        update: { value },
        create: { organizationId, userId, key, value },
      })
      revalidatePath('/settings/templates')
      return { categories }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SETTINGS },
      ],
    }
  )
}
