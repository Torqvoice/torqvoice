import type { JobEquipmentView } from '@/features/equipment/Lib/equipment.server'
import type { TaxComponent } from '@/lib/tax'
import {
  type MarkupTier,
  markupPercentForCost,
  NO_MARKUP_TIERS,
} from '@/features/inventory/Lib/partPricing'
import type { JobMeterView } from '@/features/meters/Lib/meters.server'
import type {
  ServiceConcernInput,
  ServicePartInput,
  ServiceLaborInput,
  ServiceAttachmentInput,
} from '@/features/vehicles/Schema/serviceSchema'

export interface InventoryPartOption {
  id: string
  partNumber: string | null
  barcode: string | null
  name: string
  description: string | null
  unit: string | null
  unitCost: number
  /** Purchase tax already in unitCost; null when it is not known. */
  costTaxPercent?: number | null
  sellPrice: number
  quantity: number
  /** False for a fee or consumable that is charged but never counted. */
  trackStock?: boolean
  category: string | null
  /** The part's tags; makes and models in them rank it for the job's vehicle. */
  tags?: string[]
}

export interface InitialData {
  id: string
  title: string
  description: string
  /** What the customer said at drop-off, in their words. */
  type: string
  status: string
  mileage: number | null
  /** The last known reading before this job's, for the notice beside the field. */
  lastReading?: number | null
  /** The job's reading of each of the vehicle's meters; empty while meters are off. */
  meters?: JobMeterView[]
  /** The vehicle's equipment and what the job works on; null while equipment is off. */
  equipment?: JobEquipmentView | null
  serviceDate: string
  startDateTime?: string | null
  endDateTime?: string | null
  techName: string
  diagnosticNotes: string
  invoiceNotes: string
  invoiceNumber?: string
  invoiceDate: string
  invoiceDueDate: string
  /** A draft with no invoice date of its own: it is dated the day it is issued. */
  invoiceDatedOnIssue?: boolean
  /** A draft: an empty due date is set from the payment terms when it is issued. */
  invoiceDueDatedOnIssue?: boolean
  concerns: ConcernRow[]
  partItems: ServicePartInput[]
  laborItems: ServiceLaborInput[]
  attachments: (ServiceAttachmentInput & { includeInInvoice?: boolean })[]
  subtotal: number
  taxRate: number
  taxAmount: number
  taxInclusive?: boolean
  /** The job's stored tax split, when it has one; amounts are recomputed live. */
  taxComponents?: TaxComponent[] | null
  totalAmount: number
  discountType?: string
  discountValue?: number
  discountAmount?: number
  warrantyStatus?: string | null
  warrantyMonths?: number | null
  warrantyMileage?: number | null
  warrantyNotes?: string | null
}

export interface VehicleOption {
  id: string
  label: string
}

export interface TeamMemberOption {
  id: string
  name: string
}

export interface ServiceRecordFormProps {
  vehicleId: string
  vehicleName: string
  defaultTaxRate?: number
  taxEnabled?: boolean
  defaultLaborRate?: number
  currencyCode?: string
  initialData: InitialData
  inventoryParts?: InventoryPartOption[]
  vehicles?: VehicleOption[]
  teamMembers?: TeamMemberOption[]
  currentUserName?: string
}

/**
 * A blank part line. Under a markup matrix it starts on the band for a cost of
 * nothing and moves to the right band as its cost is typed; otherwise it
 * starts on the workshop's default markup.
 */
export const emptyPart = (
  defaultMarkupPercent: number = 0,
  markupTiers: MarkupTier[] = NO_MARKUP_TIERS,
  purchaseTaxPercent: number | null = null
): ServicePartInput => {
  const followsTiers = markupTiers.length > 0
  return {
    partNumber: '',
    name: '',
    quantity: 1,
    unitPrice: 0,
    total: 0,
    unitCost: 0,
    markupPercent: followsTiers ? markupPercentForCost(0, { markupTiers }) : defaultMarkupPercent,
    // The workshop's purchase tax, so the cost typed is the supplier's net price.
    costTaxPercent: purchaseTaxPercent,
    ...(followsTiers ? { markupFollowsTiers: true } : {}),
  }
}

export const makeEmptyLabor = (defaultRate: number): ServiceLaborInput => ({
  description: '',
  hours: 0,
  rate: defaultRate,
  total: 0,
  pricingType: 'hourly',
})

export const makeEmptyService = (): ServiceLaborInput => ({
  description: '',
  hours: 1,
  rate: 0,
  total: 0,
  pricingType: 'service',
})

/**
 * A concern in the editor: the fields that are saved, and the confirmation
 * stamp the server put on it, which is shown and never sent back.
 */
export type ConcernRow = ServiceConcernInput & {
  confirmedAt?: string | null
  confirmedByName?: string | null
}
