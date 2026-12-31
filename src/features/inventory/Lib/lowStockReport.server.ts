import { db } from '@/lib/db'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { effectiveThreshold, isLow } from './lowStockAlerts'

/**
 * The parts a report lists as low: the same ones the parts list and the
 * dashboard count, so a part held to the workshop's default reorder point is
 * on it too. The reorder point shown is the one in force, not the empty one on
 * the part.
 */
export async function lowStockForReport<T extends { quantity: number; minQuantity: number }>(
  organizationId: string,
  parts: T[]
): Promise<T[]> {
  const row = await db.appSetting.findFirst({
    where: { organizationId, key: SETTING_KEYS.LOW_STOCK_DEFAULT_THRESHOLD },
    select: { value: true },
  })
  const parsed = Number(row?.value)
  const fallback = Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  return parts
    .filter((part) => isLow(part, fallback))
    .map((part) => ({ ...part, minQuantity: effectiveThreshold(part, fallback) }))
}
