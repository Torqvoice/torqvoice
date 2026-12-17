import { z } from 'zod'
import { roundMoney } from '@/lib/money'
import {
  checkLineAmounts,
  LABOR_HOURS_MAX,
  LINE_TOTAL_MAX,
  QUANTITY_MAX,
  READING_MAX,
  UNIT_PRICE_MAX,
} from '@/lib/input-limits'
import { uploadUrlSchema } from '@/lib/upload-url'

export const servicePartSchema = z
  .object({
    partNumber: z.string().optional(),
    name: z.string().min(1, 'Part name is required'),
    quantity: z.coerce.number().min(0).max(QUANTITY_MAX).default(1),
    /** Unit of measure snapshotted from the picked inventory part. */
    unit: z.string().nullish(),
    category: z.string().nullish(),
    unitPrice: z.coerce.number().min(0).max(UNIT_PRICE_MAX).default(0),
    /** Held to the cent on save, whatever the page worked it out as. */
    total: z.coerce.number().min(0).max(LINE_TOTAL_MAX).default(0).transform(roundMoney),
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
    inventoryPartId: z.string().optional(),
    /**
     * Whether the document's tax is charged on this line. Left out by a caller
     * that does not choose, and the server then takes the workshop's answer
     * for this kind of line (Settings, Tax).
     */
    taxable: z.boolean().optional(),
  })
  // A priced part billed none of: a quantity of zero puts a price on the
  // line and nothing on the invoice. A free part (no price) may still be
  // listed at zero, as a note of what was used.
  // Its quantity times its price is checked too, whatever total was sent.
  .superRefine((part, ctx) =>
    checkLineAmounts(
      { count: part.quantity, price: part.unitPrice },
      ctx,
      { count: 'quantity', total: 'total' },
      { pricedNeedsCount: true }
    )
  )

/**
 * Hours may be zero: a line a technician has started and not yet clocked
 * time on (live labour from the phone), or work done for nothing, is a real
 * line. Only negatives and absurd figures are refused.
 */
export const serviceLaborSchema = z
  .object({
    description: z.string().min(1, 'Description is required'),
    hours: z.coerce.number().min(0).max(LABOR_HOURS_MAX).default(0),
    rate: z.coerce.number().min(0).max(UNIT_PRICE_MAX).default(0),
    /** Held to the cent on save, whatever the page worked it out as. */
    total: z.coerce.number().min(0).max(LINE_TOTAL_MAX).default(0).transform(roundMoney),
    pricingType: z.enum(['hourly', 'service', 'shopFee']).default('hourly'),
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

export const serviceAttachmentSchema = z.object({
  fileName: z.string(),
  fileUrl: uploadUrlSchema,
  fileType: z.string(),
  fileSize: z.number(),
  // 'dropoff' is a photo of the car as it arrived: kept apart from the job's
  // photos and off the invoice unless somebody chooses otherwise.
  category: z.enum(['image', 'diagnostic', 'document', 'video', 'dropoff']).default('diagnostic'),
  description: z.string().optional(),
  includeInInvoice: z.boolean().default(true),
})

/**
 * One thing the customer asked about.
 *
 * The id is what separates this from the parts and labour arrays beside it.
 * Those are replaced wholesale on every save, which is fine because nothing
 * points at them. Findings point at concerns, so a concern that survives an
 * edit has to keep its id or the link from its diagnosis is quietly cut.
 */
/** Long enough for a paragraph, short enough that nobody pastes a manual in. */
const concernText = z.string().max(2000).nullable().optional()

export const serviceConcernSchema = z.object({
  id: z.string().optional(),
  /** The condition: what the customer reported, or what was observed. */
  description: z.string().min(1, 'Concern is required'),
  sortOrder: z.coerce.number().int().min(0).default(0),
  cause: concernText,
  correction: concernText,
  /** How the fix was checked. */
  confirmation: concernText,
  /**
   * Whether somebody has ticked this concern as confirmed. Who and when are
   * the server's to say, from the session, at the moment the tick arrives.
   */
  confirmed: z.boolean().optional(),
})

export const createServiceSchema = z.object({
  // null = parts-only / counter sale (no vehicle); customerId is required then
  vehicleId: z.string().nullable(),
  customerId: z.string().nullable().optional(),
  title: z.string().min(1, 'Title is required'),
  description: z.string().optional(),
  type: z.enum(['maintenance', 'repair', 'upgrade', 'inspection']).default('maintenance'),
  // `scheduled` is a booked job whose car has not arrived: an online booking or
  // one made from the calendar. The work order page sends the status back as
  // it found it, so without it here such a job could not be saved at all.
  status: z
    .enum(['scheduled', 'pending', 'in-progress', 'waiting-parts', 'completed'])
    .default('pending'),
  cost: z.coerce.number().min(0).default(0),
  /** Never below zero, and an odometer's worth at most, as the technician app takes it. */
  mileage: z.coerce.number().int().min(0).max(READING_MAX).nullable().optional(),
  serviceDate: z.string().default(() => new Date().toISOString()),
  shopName: z.string().optional(),
  techName: z.string().optional(),
  parts: z.string().optional(),
  laborHours: z.coerce.number().optional(),
  diagnosticNotes: z.string().optional(),
  invoiceNotes: z.string().optional(),
  concerns: z.array(serviceConcernSchema).optional(),
  partItems: z.array(servicePartSchema).optional(),
  laborItems: z.array(serviceLaborSchema).optional(),
  attachments: z.array(serviceAttachmentSchema).optional(),
  subtotal: z.coerce.number().min(0).default(0),
  taxRate: z.coerce.number().min(0).default(0),
  taxAmount: z.coerce.number().min(0).default(0),
  taxInclusive: z.boolean().default(false),
  totalAmount: z.coerce.number().min(0).default(0),
  discountType: z.enum(['none', 'percentage', 'fixed']).optional(),
  discountValue: z.coerce.number().min(0).default(0),
  discountAmount: z.coerce.number().min(0).default(0),
  invoiceNumber: z.string().optional(),
  invoiceDate: z.string().optional(),
  invoiceDueDate: z.string().optional(),
  /** 'none' clears the warranty; see normalizeWarranty for how the four combine. */
  warrantyStatus: z.enum(['none', 'included', 'not_included']).optional(),
  warrantyMonths: z.coerce.number().int().min(0).optional(),
  warrantyMileage: z.coerce.number().int().min(0).optional(),
  warrantyNotes: z.string().optional(),
})

export const updateServiceSchema = createServiceSchema.partial().extend({
  id: z.string(),
})

/**
 * What one tab of a work order changed (saveServiceRecordChanges). The money
 * is not among it: the server reckons the totals from what is stored, so a
 * tab holding an old copy of the lines cannot write totals that belong to
 * them. Nor the fields the page has no control for.
 */
export const saveServiceChangesSchema = updateServiceSchema.omit({
  customerId: true,
  cost: true,
  shopName: true,
  techName: true,
  parts: true,
  laborHours: true,
  attachments: true,
  subtotal: true,
  taxAmount: true,
  taxInclusive: true,
  totalAmount: true,
  discountAmount: true,
})

export type ServiceAttachmentInput = z.infer<typeof serviceAttachmentSchema>
export type ServiceConcernInput = z.infer<typeof serviceConcernSchema>
/**
 * The editor also tracks whether the price was typed over the cost-and-markup
 * formula, so a later edit to the cost restates the margin instead of
 * overwriting what was entered. It describes how the row was edited rather
 * than anything about the part, so it is client-only: the schema above has no
 * such field and strips it on save.
 */
export type ServicePartInput = z.infer<typeof servicePartSchema> & {
  priceOverridden?: boolean
  /** See PricedRow.markupFollowsTiers: client-only like the flag above. */
  markupFollowsTiers?: boolean
}
export type ServiceLaborInput = z.infer<typeof serviceLaborSchema>
export type CreateServiceInput = z.infer<typeof createServiceSchema>
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>
