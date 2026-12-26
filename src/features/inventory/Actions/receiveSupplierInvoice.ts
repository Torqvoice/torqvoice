'use server'

import { z } from 'zod'
import { db } from '@/lib/db'
import { QUANTITY_MAX, UNIT_PRICE_MAX } from '@/lib/input-limits'
import { roundMoney } from '@/lib/money'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { withAuth } from '@/lib/with-auth'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { normalizeBarcode } from '../Lib/barcode'
import { onInventoryChanged } from '../Lib/onInventoryChanged'
import {
  markupPercentForCost,
  priceFromCostAndMarkup,
  priceFromCostAndMultiplier,
  readPartsPricingSettings,
} from '../Lib/partPricing'
import { reconcileInventoryForParts } from '../Lib/reconcileStock'
import { MAX_INVOICE_LINES, partNumberKey, receivedInvoiceNote } from '../Lib/supplierInvoice'
import { findReceivedInvoice } from '../Lib/supplierInvoiceScan.server'

const PRICING = {
  defaultMarkupPercent: SETTING_KEYS.PARTS_DEFAULT_MARKUP_PERCENT,
  markupAppliesToInventory: SETTING_KEYS.PARTS_MARKUP_APPLIES_TO_INVENTORY,
  markupTiers: SETTING_KEYS.PARTS_MARKUP_TIERS,
}

const receiveSchema = z.object({
  supplier: z.string().trim().max(200),
  invoiceNumber: z.string().trim().max(100),
  /** The person was told this invoice is in stock already, and wants it again. */
  again: z.boolean().default(false),
  lines: z
    .array(
      z.object({
        /** The stocked part this is; null for one to add. */
        inventoryPartId: z.string().max(100).nullable(),
        name: z.string().trim().min(1, 'Part name is required').max(300),
        partNumber: z.string().trim().max(100),
        barcode: z.string().trim().max(50),
        unit: z.string().trim().max(20),
        quantity: z.number().positive().max(QUANTITY_MAX),
        /** What one cost the workshop, purchase tax included when it pays one. */
        unitCost: z.number().min(0).max(UNIT_PRICE_MAX),
        /** The purchase tax in unitCost; null when the workshop pays none. */
        costTaxPercent: z.number().min(0).max(100).nullish(),
      })
    )
    .min(1)
    .max(MAX_INVOICE_LINES),
})

export type ReceivedInvoice =
  /** Nothing was written: the invoice was received before. */
  | { status: 'receivedBefore'; note: string; at: string }
  | { status: 'received'; restocked: number; created: number; supplier: string; number: string }

/**
 * Puts a supplier invoice's parts in stock: the ones the workshop has go up by
 * what was delivered and take the new cost, the others are added.
 *
 * All of it in one transaction with the stock ledger, so a delivery is either
 * on the shelf or it is not. The sell price of a part that is already there is
 * left alone, because it is the workshop's own decision.
 */
export async function receiveSupplierInvoice(input: unknown) {
  return withAuth(
    async ({ userId, organizationId }): Promise<ReceivedInvoice> => {
      const { supplier, invoiceNumber, again, lines } = receiveSchema.parse(input)

      const settings = Object.fromEntries(
        (
          await db.appSetting.findMany({
            where: {
              organizationId,
              key: { in: [SETTING_KEYS.INVENTORY_MARKUP_MULTIPLIER, ...Object.values(PRICING)] },
            },
            select: { key: true, value: true },
          })
        ).map(({ key, value }) => [key, value])
      )
      const multiplier = Number(settings[SETTING_KEYS.INVENTORY_MARKUP_MULTIPLIER]) || 0
      const pricing = readPartsPricingSettings(settings, PRICING)
      // The catalog markup when the workshop has applied one, as on the part
      // form, and else its markup for parts: a new part must not quietly be
      // put up for sale at what it cost.
      const sellPriceOf = (unitCost: number) =>
        multiplier > 0
          ? priceFromCostAndMultiplier(unitCost, multiplier)
          : priceFromCostAndMarkup(unitCost, markupPercentForCost(unitCost, pricing))

      const result = await db.$transaction(
        async (tx) => {
          if (invoiceNumber) {
            // Two people, or one double tap, receiving the same delivery: the
            // second waits here and then finds the first one's entries.
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`supplier-invoice:${organizationId}:${invoiceNumber}`}))`
            const before = again
              ? null
              : await findReceivedInvoice(tx, organizationId, invoiceNumber)
            if (before) return { status: 'receivedBefore' as const, ...before }
          }

          const wanted = [...new Set(lines.flatMap((line) => line.inventoryPartId ?? []))]
          const owned = new Map(
            (
              await tx.inventoryPart.findMany({
                where: { id: { in: wanted }, organizationId, isArchived: false },
                select: { id: true, supplier: true, trackStock: true },
              })
            ).map((part) => [part.id, part])
          )
          if (owned.size !== wanted.length) {
            throw new Error('A part on this invoice is no longer in stock. Scan it again.')
          }

          // The ledger passes over these, so the delivery would leave no trace.
          if ([...owned.values()].some((part) => !part.trackStock)) {
            throw new Error('Stock is not counted for a part on this invoice.')
          }

          // A barcode belongs to one part, archived ones included. A new part
          // that asks for a taken one is added without it.
          const barcodes = lines.flatMap((line) => normalizeBarcode(line.barcode) ?? [])
          const taken = new Set(
            (
              await tx.inventoryPart.findMany({
                where: { organizationId, barcode: { in: barcodes } },
                select: { barcode: true },
              })
            ).map((part) => part.barcode)
          )

          const added = new Map<string, string>()
          const delivered: { inventoryPartId: string; quantity: number }[] = []
          for (const line of lines) {
            const unitCost = roundMoney(line.unitCost)
            const costTaxPercent = line.costTaxPercent ?? null
            const existing = line.inventoryPartId ? owned.get(line.inventoryPartId) : undefined
            let partId = existing?.id
            if (existing) {
              await tx.inventoryPart.updateMany({
                where: { id: existing.id, organizationId },
                data: {
                  // A free replacement says nothing about what the part costs.
                  ...(unitCost > 0 && { unitCost, costTaxPercent }),
                  ...(!existing.supplier && supplier && { supplier }),
                },
              })
            } else {
              // The same new part on two lines of one invoice is one part.
              const barcode = normalizeBarcode(line.barcode)
              const key = partNumberKey(line.partNumber) || (barcode ? `barcode:${barcode}` : '')
              partId = key ? added.get(key) : undefined
              if (!partId) {
                const part = await tx.inventoryPart.create({
                  data: {
                    name: line.name,
                    partNumber: line.partNumber || null,
                    barcode: barcode && !taken.has(barcode) ? barcode : null,
                    unit: line.unit || null,
                    supplier: supplier || null,
                    // Counted in below, so the history starts with the delivery.
                    quantity: 0,
                    unitCost,
                    costTaxPercent,
                    sellPrice: sellPriceOf(unitCost),
                    userId,
                    organizationId,
                  },
                  select: { id: true },
                })
                partId = part.id
                if (barcode) taken.add(barcode)
                added.set(key || part.id, part.id)
              }
            }
            if (partId) delivered.push({ inventoryPartId: partId, quantity: line.quantity })
          }

          // Taking away what "was" there of nothing puts it on the shelf.
          await reconcileInventoryForParts(tx, organizationId, delivered, [], {
            reason: 'supplier_invoice',
            userId,
            note: receivedInvoiceNote(invoiceNumber, supplier) || null,
          })

          return {
            status: 'received' as const,
            restocked: owned.size,
            created: added.size,
            supplier,
            number: invoiceNumber,
          }
        },
        { timeout: 30_000 }
      )

      if (result.status === 'received') await onInventoryChanged(organizationId)
      return result
    },
    {
      requiredPermissions: [
        { action: PermissionAction.CREATE, subject: PermissionSubject.INVENTORY },
        { action: PermissionAction.UPDATE, subject: PermissionSubject.INVENTORY },
      ],
      audit: ({ result }) =>
        result.status === 'received'
          ? {
              action: 'inventory.receiveInvoice',
              entity: 'InventoryPart',
              details: {
                key: 'inventory_receiveInvoice',
                params: {
                  invoice: receivedInvoiceNote(result.number, result.supplier) || '-',
                  count: result.restocked + result.created,
                },
              },
              metadata: { restocked: result.restocked, created: result.created },
            }
          : null,
    }
  )
}
