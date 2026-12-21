import type { ServicePartInput } from '@/features/vehicles/Schema/serviceSchema'
import {
  costFromNetAndTax,
  hasMarkupTiers,
  lineTotal,
  markupPercentForCost,
  priceFromCostAndMarkup,
  type PricingSettings,
} from './partPricing'

/** One line of a supplier invoice as the person left it on the review screen. */
export interface ReviewedInvoiceLine {
  /** The stocked part it is, null for a new one. Only used when receiving into stock. */
  inventoryPartId: string | null
  name: string
  partNumber: string
  barcode: string
  unit: string
  category: string | null
  quantity: number
  netUnitCost: number
}

/**
 * The job lines for parts bought for that job, priced the way a typed line is:
 * the net price plus the workshop's purchase tax, then its markup.
 *
 * Never linked to a stocked part, even when the workshop keeps the same one.
 * The link takes the part off the shelf, and these never were on it.
 */
export function jobLinesFromInvoice(
  lines: readonly ReviewedInvoiceLine[],
  pricing: PricingSettings
): ServicePartInput[] {
  const taxPercent = pricing.purchaseTaxPercent ?? null
  return lines.map((line) => {
    const unitCost =
      taxPercent === null ? line.netUnitCost : costFromNetAndTax(line.netUnitCost, taxPercent)
    const markupPercent = markupPercentForCost(unitCost, pricing)
    const unitPrice = priceFromCostAndMarkup(unitCost, markupPercent)
    return {
      partNumber: line.partNumber,
      name: line.name,
      quantity: line.quantity,
      unit: line.unit || null,
      category: line.category,
      unitCost,
      costTaxPercent: taxPercent,
      markupPercent,
      unitPrice,
      total: lineTotal(line.quantity, unitPrice),
      ...(hasMarkupTiers(pricing) ? { markupFollowsTiers: true } : {}),
    }
  })
}
