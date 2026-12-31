import { db } from '@/lib/db'
import {
  type PricedPart,
  readPartsPricingSettings,
  resolvePartPrice,
} from '@/features/inventory/Lib/partPricing'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'

const KEYS = {
  defaultMarkupPercent: SETTING_KEYS.PARTS_DEFAULT_MARKUP_PERCENT,
  markupAppliesToInventory: SETTING_KEYS.PARTS_MARKUP_APPLIES_TO_INVENTORY,
  markupTiers: SETTING_KEYS.PARTS_MARKUP_TIERS,
}

/**
 * What a stocked tire is sold at here: the price it would get on any other
 * job. Its own sell price, or its cost when it has none, or cost plus markup
 * in a workshop that prices its stock that way. Taken from the sell price
 * alone, a tire without one went on the job for nothing, and was offered first
 * as the cheapest.
 */
export async function tirePricer(organizationId: string): Promise<(part: PricedPart) => number> {
  const rows = await db.appSetting.findMany({
    where: { organizationId, key: { in: Object.values(KEYS) } },
    select: { key: true, value: true },
  })
  const pricing = readPartsPricingSettings(
    Object.fromEntries(rows.map(({ key, value }) => [key, value])),
    KEYS
  )
  return (part) => resolvePartPrice(part, pricing).unitPrice
}
