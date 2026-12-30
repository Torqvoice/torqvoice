import type { TxClient } from '@/lib/db'
import { markupFromCostAndPrice } from '@/features/inventory/Lib/partPricing'
import { reconcileInventoryForParts } from '@/features/inventory/Lib/reconcileStock'
import { loadTaxApplies } from '@/features/settings/Lib/loadTaxApplies'

export type TireLineInput = {
  serviceRecordId: string
  /** Shown on the job and the invoice. The stocked part's name, or the set. */
  name: string
  partNumber: string | null
  quantity: number
  /** Unit of measure snapshotted from the stocked part; null for a set. */
  unit: string | null
  category?: string | null
  unitPrice: number
  unitCost: number
  /** Purchase tax already in unitCost; null when it is not known. */
  costTaxPercent: number | null
  /** Null for a set that is not a catalogue item, which moves no stock. */
  inventoryPartId: string | null
  /**
   * Denormalised job label for the stock ledger, so the movement still reads
   * sensibly once the record is gone.
   */
  recordLabel: string
}

/**
 * Puts the tires on a job, and takes them off the shelf.
 *
 * These are one operation, not two. Deleting a work order restocks every
 * linked part line it finds, so a line written without the matching movement
 * hands back stock that was never taken: sell four tires, delete the job, and
 * the shelf now claims eight. Keeping the write and the movement in one
 * function is what stops the two drifting apart again.
 *
 * A line with no inventoryPartId is free text and moves nothing, which is the
 * same rule the parts editor follows.
 *
 * MUST be called inside a transaction, so the line, the stock and the ledger
 * commit or roll back together.
 */
export async function addTireLineToRecord(
  tx: TxClient,
  organizationId: string,
  userId: string | null,
  line: TireLineInput
): Promise<void> {
  await tx.servicePart.create({
    data: {
      serviceRecordId: line.serviceRecordId,
      name: line.name,
      partNumber: line.partNumber,
      quantity: line.quantity,
      unit: line.unit,
      category: line.category ?? null,
      unitPrice: line.unitPrice,
      unitCost: line.unitCost,
      costTaxPercent: line.costTaxPercent,
      // Stored beside the cost, as for any part line, or the job shows tires
      // sold well over cost as sold at 0%.
      markupPercent: markupFromCostAndPrice(line.unitCost, line.unitPrice),
      total: Math.round(line.unitPrice * line.quantity * 100) / 100,
      inventoryPartId: line.inventoryPartId,
      // Tires are a part, taxed as the workshop taxes parts.
      taxable: (await loadTaxApplies(organizationId, tx)).parts,
    },
  })

  if (!line.inventoryPartId) return

  await reconcileInventoryForParts(
    tx,
    organizationId,
    [],
    [{ inventoryPartId: line.inventoryPartId, quantity: line.quantity }],
    {
      reason: 'service_record',
      userId,
      serviceRecordId: line.serviceRecordId,
      serviceRecordLabel: line.recordLabel,
    }
  )
}
