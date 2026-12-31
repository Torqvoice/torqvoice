import {
  hasMarkupTiers,
  markupPercentForCost,
  type PricingSettings,
} from '@/features/inventory/Lib/partPricing'
import type { JobEquipmentView } from '@/features/equipment/Lib/equipment.server'
import type { QuotePartInput, QuoteLaborInput } from '@/features/quotes/Schema/quoteSchema'

export type { QuotePartInput, QuoteLaborInput }

export interface QuoteAttachment {
  id: string
  fileName: string
  fileUrl: string
  fileType: string
  fileSize: number
  category: string
  description: string | null
  includeInInvoice: boolean
}

export type TabType = 'details' | 'images' | 'documents'

export interface QuoteRecord {
  id: string
  quoteNumber: string | null
  title: string
  description: string | null
  status: string
  validUntil: Date | null
  subtotal: number
  taxRate: number
  taxAmount: number
  taxInclusive: boolean
  /** The stored split, read leniently; see src/lib/tax-components.ts. */
  taxComponents?: unknown
  discountType: string | null
  discountValue: number
  discountAmount: number
  totalAmount: number
  notes: string | null
  /** The warranty offered on this quote; see src/lib/warranty.ts. */
  warrantyStatus?: string | null
  warrantyMonths?: number | null
  warrantyMileage?: number | null
  warrantyNotes?: string | null
  customerMessage: string | null
  /** The customer's reference / PO. Null while the workshop has the field off. */
  customerReference?: string | null
  /** The vehicle's equipment and what the quote is for; null while equipment is off. */
  equipment?: JobEquipmentView | null
  responseDismissedAt?: Date | null
  publicToken: string | null
  sharedAt: Date | null
  viewCount: number
  lastViewedAt: Date | null
  convertedToId: string | null
  /** The job it became; null when it is no job yet, or the job was deleted. */
  convertedJob?: { id: string; vehicleId: string | null } | null
  inspectionId: string | null
  createdAt: Date
  updatedAt: Date
  partItems: {
    id: string
    partNumber: string | null
    name: string
    quantity: number
    unit?: string | null
    category?: string | null
    unitCost?: number
    markupPercent?: number
    costTaxPercent?: number | null
    unitPrice: number
    total: number
    excluded?: boolean
    taxable?: boolean
    inventoryPartId?: string | null
  }[]
  laborItems: {
    id: string
    description: string
    hours: number
    rate: number
    total: number
    pricingType?: string
    excluded?: boolean
    taxable?: boolean
  }[]
  customer: {
    id: string
    name: string
    email: string | null
    phone: string | null
    address: string | null
    company: string | null
    laborRate?: number | null
  } | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    vin: string | null
    licensePlate: string | null
    hsn?: string | null
    tsn?: string | null
    mileage: number
    /** Whose vehicle it is; null for one that is nobody's yet. */
    customerId: string | null
  } | null
  /** A vehicle that is only on this quote; see Lib/typedVehicle.ts. */
  typedVehicleYear?: number | null
  typedVehicleMake?: string | null
  typedVehicleModel?: string | null
  typedVehiclePlate?: string | null
  typedVehicleVin?: string | null
}

/**
 * A blank part line, on the workshop's markup like a blank work order line:
 * the default markup, or under a matrix the band for a cost of nothing, which
 * moves to the right band as the cost is typed.
 */
export const emptyPart = (pricing: PricingSettings = {}): QuotePartInput => {
  const followsTiers = hasMarkupTiers(pricing)
  return {
    partNumber: '',
    name: '',
    quantity: 1,
    unit: null,
    category: null,
    unitCost: 0,
    markupPercent: markupPercentForCost(0, pricing),
    // The workshop's purchase tax, so the cost typed is the supplier's net price.
    costTaxPercent: pricing.purchaseTaxPercent ?? null,
    unitPrice: 0,
    total: 0,
    excluded: false,
    priceOverridden: false,
    ...(followsTiers ? { markupFollowsTiers: true } : {}),
    // Free-text line by default; set when picked from stock.
    inventoryPartId: null,
  }
}

export const makeEmptyLabor = (defaultRate: number): QuoteLaborInput => ({
  description: '',
  hours: 0,
  rate: defaultRate,
  total: 0,
  pricingType: 'hourly',
  excluded: false,
})

export const makeEmptyService = (): QuoteLaborInput => ({
  description: '',
  hours: 1,
  rate: 0,
  total: 0,
  pricingType: 'service',
  excluded: false,
})
