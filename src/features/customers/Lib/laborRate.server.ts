import 'server-only'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { db } from '@/lib/db'
import { laborRateFor } from './laborRate'

/** What a new labor line for this customer starts at: their rate, else the workshop's. */
export async function newLineLaborRate(
  organizationId: string,
  customer: { laborRate?: number | null } | null | undefined
): Promise<number> {
  const setting = await db.appSetting.findUnique({
    where: { organizationId_key: { organizationId, key: SETTING_KEYS.DEFAULT_LABOR_RATE } },
    select: { value: true },
  })
  const workshopRate = Number(setting?.value)
  return laborRateFor(
    customer,
    Number.isFinite(workshopRate) && workshopRate > 0 ? workshopRate : 0
  )
}
