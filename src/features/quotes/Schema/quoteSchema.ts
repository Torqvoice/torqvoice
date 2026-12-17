import { z } from 'zod'
import { roundMoney } from '@/lib/money'
import {
  checkLineAmounts,
  LABOR_HOURS_MAX,
  LINE_TOTAL_MAX,
  QUANTITY_MAX,
  UNIT_PRICE_MAX,
} from '@/lib/input-limits'
import { uploadUrlSchema } from '@/lib/upload-url'
import { typedVehicleSchema } from './typedVehicleSchema'

/**
 * A quote's lines follow the work order's rules (serviceSchema), since a
 * quote becomes one: no negatives, nothing past lib/input-limits.ts, no
 * priced part at a quantity of zero, and each total held to the cent.
 * Checked on a save only: a quote saved before these rules still opens and
 * converts, its lines copied as they are.
 */
export const quotePartSchema = z
  .object({
    partNumber: z.string().optional(),
    name: z.string().min(1, 'Part name is required'),
    quantity: z.coerce.number().min(0).max(QUANTITY_MAX).default(1),
    /** Unit of measure snapshotted from the picked inventory part. */
    unit: z.string().nullish(),
    category: z.string().nullish(),
    unitCost: z.coerce.number().min(0).max(UNIT_PRICE_MAX).default(0),
    /**
     * Selling below cost is a real decision (a goodwill line, matching a price),
     * and the markup has to be able to say so. Floored at -100, which is giving
     * the part away: anything lower would imply a negative price, which
     * unitPrice already refuses.
     */
    markupPercent: z.coerce.number().min(-100).default(0),
    /**
     * Purchase tax already in unitCost (see ServicePart.costTaxPercent). Null
     * or left out for a cost entered as a whole.
     */
    costTaxPercent: z.coerce.number().min(0).max(100).nullish(),
    unitPrice: z.coerce.number().min(0).max(UNIT_PRICE_MAX).default(0),
    /** Held to the cent on save, whatever the page worked it out as. */
    total: z.coerce.number().min(0).max(LINE_TOTAL_MAX).default(0).transform(roundMoney),
    excluded: z.boolean().optional().default(false),
    /**
     * Set when the line was picked from stock. Carried through to ServicePart on
     * conversion so the resulting job deducts this exact inventory item.
     */
    inventoryPartId: z.string().nullish(),
    /**
     * Whether the document's tax is charged on this line. Left out by a caller
     * that does not choose, and the server then takes the workshop's answer
     * for this kind of line (Settings, Tax).
     */
    taxable: z.boolean().optional(),
  })
  // A free part may still be listed at zero; a priced one may not.
  .superRefine((part, ctx) =>
    checkLineAmounts(
      { count: part.quantity, price: part.unitPrice },
      ctx,
      { count: 'quantity', total: 'total' },
      { pricedNeedsCount: true }
    )
  )

/** Hours may be zero, as on a work order: only negatives and absurd figures are refused. */
export const quoteLaborSchema = z
  .object({
    description: z.string().min(1, 'Description is required'),
    hours: z.coerce.number().min(0).max(LABOR_HOURS_MAX).default(0),
    rate: z.coerce.number().min(0).max(UNIT_PRICE_MAX).default(0),
    /** Held to the cent on save, whatever the page worked it out as. */
    total: z.coerce.number().min(0).max(LINE_TOTAL_MAX).default(0).transform(roundMoney),
    pricingType: z.enum(['hourly', 'service', 'shopFee']).default('hourly'),
    excluded: z.boolean().optional().default(false),
    /**
     * Whether the document's tax is charged on this line. Left out by a caller
     * that does not choose, and the server then takes the workshop's answer
     * for this kind of line (Settings, Tax).
     */
    taxable: z.boolean().optional(),
  })
  .superRefine((labor, ctx) =>
    checkLineAmounts({ count: labor.hours, price: labor.rate }, ctx, {
      count: 'hours',
      total: 'total',
    })
  )

export const quoteAttachmentSchema = z.object({
  fileName: z.string(),
  fileUrl: uploadUrlSchema,
  fileType: z.string(),
  fileSize: z.number(),
  category: z.enum(['image', 'document']).default('image'),
  description: z.string().optional(),
  includeInInvoice: z.boolean().default(true),
})

export const quoteStatusSchema = z.enum([
  'draft',
  'sent',
  'accepted',
  'rejected',
  'expired',
  'converted',
  'changes_requested',
])

export const createQuoteSchema = z.object({
  title: z.string().min(1, 'Title is required'),
  description: z.string().optional(),
  status: quoteStatusSchema.default('draft'),
  validUntil: z.string().optional(),
  customerId: z.string().optional(),
  vehicleId: z.string().optional(),
  /**
   * A vehicle for this quote only, instead of a saved one. Null takes the
   * typed one off. Left out (a page from before the field) it says nothing
   * about it: what is typed stays until a saved vehicle is picked.
   */
  typedVehicle: typedVehicleSchema.nullable().optional(),
  partItems: z.array(quotePartSchema).optional(),
  laborItems: z.array(quoteLaborSchema).optional(),
  subtotal: z.coerce.number().min(0).default(0),
  taxRate: z.coerce.number().min(0).default(0),
  taxAmount: z.coerce.number().min(0).default(0),
  taxInclusive: z.boolean().default(false),
  discountType: z.enum(['none', 'percentage', 'fixed']).optional(),
  discountValue: z.coerce.number().min(0).default(0),
  discountAmount: z.coerce.number().min(0).default(0),
  totalAmount: z.coerce.number().min(0).default(0),
  notes: z.string().optional(),
  inspectionId: z.string().optional(),
  /** 'none' clears the warranty; see normalizeWarranty for how the four combine. */
  warrantyStatus: z.enum(['none', 'included', 'not_included']).optional(),
  warrantyMonths: z.coerce.number().int().min(0).optional(),
  warrantyMileage: z.coerce.number().int().min(0).optional(),
  warrantyNotes: z.string().optional(),
})

export const updateQuoteSchema = createQuoteSchema.partial().extend({
  id: z.string(),
})

export type QuoteAttachmentInput = z.infer<typeof quoteAttachmentSchema>
/**
 * The editor also tracks whether the price was typed over the cost-and-markup
 * formula, so a later edit to the cost restates the margin instead of
 * overwriting what was entered. It describes how the row was edited rather
 * than anything about the part, so it is client-only: the schema above has no
 * such field and strips it on save.
 */
export type QuotePartInput = z.infer<typeof quotePartSchema> & {
  priceOverridden?: boolean
  /** See PricedRow.markupFollowsTiers: client-only like the flag above. */
  markupFollowsTiers?: boolean
}
export type QuoteLaborInput = z.infer<typeof quoteLaborSchema>
export type CreateQuoteInput = z.infer<typeof createQuoteSchema>
export type UpdateQuoteInput = z.infer<typeof updateQuoteSchema>
