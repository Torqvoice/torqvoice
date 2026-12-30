import type { PrintableCustomField } from '@/features/custom-fields/Lib/customFieldText'
import type { PrintableEquipmentLists } from '@/features/equipment/Lib/equipmentPrint'
import type { InvoiceLayoutConfig } from '@/features/settings/Schema/invoiceLayoutSchema'
import type { VehiclePhotoPrint } from '@/features/invoice-designer/Spec/buildSpec'

export interface TemplateConfig {
  primaryColor?: string
  /** Sheet color behind the document. Unset leaves the paper white. */
  backgroundColor?: string
  /** Body and heading color. Unset leaves the near-black default. */
  textColor?: string
  /**
   * The company name on the letterhead. Unset leaves each header style its own
   * default, which is white on the styles that set the name into a colored band
   * and the primary color on the styles that set it on white.
   */
  companyTextColor?: string
  /**
   * The line where the sheet meets the frame, on header styles that have one.
   * Empty means no line.
   */
  frameBorderColor?: string
  /**
   * The frame's drop shadow onto the sheet: the stored setting value.
   * 'false' or false prints a flat edge; 'thin' and 'wide' size it.
   */
  frameShadow?: boolean | string
  /** Which edge the rail runs down. Defaults to the left. */
  frameSide?: 'left' | 'right'
  /** Rounding, in points, where the rail meets the header band. */
  frameRadius?: number
  fontFamily?: string
  showLogo?: boolean
  showCompanyName?: boolean
  headerStyle?: string
  logoSize?: number
  layoutConfig?: InvoiceLayoutConfig
}

export interface InvoiceData {
  id: string
  title: string
  /** The job's status; a cancelled invoice prints marked as cancelled. */
  status?: string
  description: string | null
  type: string
  serviceDate: Date
  startDateTime?: Date | null
  invoiceDate?: Date | null
  invoiceDueDate?: Date | null
  shopName: string | null
  techName: string | null
  technician?: { name: string } | null
  mileage: number | null
  diagnosticNotes: string | null
  invoiceNotes: string | null
  subtotal: number
  taxRate: number
  taxAmount: number
  taxInclusive?: boolean
  /** The stored split, when the job has one; see src/lib/tax-components.ts. */
  taxComponents?: unknown
  /**
   * The sum of the taxable lines, or null when every line is taxed. Absent
   * where a caller predates untaxed lines, which means the same.
   */
  taxableSubtotal?: number | null
  totalAmount: number
  cost: number
  invoiceNumber: string | null
  /** The customer's reference / PO, already null for a workshop that has the field off. */
  customerReference?: string | null
  discountType?: string | null
  discountValue?: number
  discountAmount?: number
  partItems: {
    partNumber: string | null
    name: string
    quantity: number
    unit?: string | null
    /** For a layout that groups the lines by category. */
    category?: string | null
    unitPrice: number
    total: number
    /** False when the document's tax is not charged on the line. */
    taxable?: boolean | null
  }[]
  laborItems: {
    description: string
    hours: number
    rate: number
    total: number
    pricingType?: string
    /** False when the document's tax is not charged on the line. */
    taxable?: boolean | null
  }[]
  customFields?: PrintableCustomField[]
  /**
   * The vehicle's and the customer's own custom fields. They print only where
   * a design places one; unlike `customFields` they are never added to the
   * extras panel on their own.
   */
  recordCustomFields?: PrintableCustomField[]
  findings?: Array<{ description: string; severity: string; notes: string | null }>
  /**
   * What is fitted to the vehicle, unformatted: the items the job works on
   * and everything on the vehicle, for a design's Equipment section to pick
   * from. Absent or empty while equipment is off.
   */
  equipment?: PrintableEquipmentLists
  /**
   * The vehicle's photo, prepared on the server as data URIs for the style
   * the design prints it in. Absent when the design does not print it or the
   * vehicle has none; never a file address.
   */
  vehiclePhoto?: VehiclePhotoPrint
  /** 'included', 'not_included' or null; see src/lib/warranty.ts. */
  warrantyStatus?: string | null
  warrantyMonths?: number | null
  warrantyMileage?: number | null
  warrantyExpiresAt?: Date | string | null
  warrantyNotes?: string | null
  customer?: {
    name: string
    email: string | null
    phone: string | null
    address: string | null
    company: string | null
    taxId?: string | null
    customerNumber?: string | null
  } | null
  vehicle: {
    make: string
    model: string
    year: number
    vin: string | null
    licensePlate: string | null
    /** German type approval key. Absent where a caller predates it. */
    hsn?: string | null
    tsn?: string | null
    /** The owner's fleet / unit number; null for a workshop that has the field off. */
    fleetNumber?: string | null
    /**
     * The vehicle's meters besides the odometer as this document prints them,
     * unformatted: the job's readings on an invoice or work order, the
     * vehicle's current ones on a quote. Empty while meters are off.
     */
    meterReadings?: { name: string; unit: string; value: number }[]
    mileage: number
    customer: {
      name: string
      email: string | null
      phone: string | null
      address: string | null
      company: string | null
      taxId?: string | null
      customerNumber?: string | null
    } | null
  } | null
}

export interface WorkshopInfo {
  name: string
  address: string
  phone: string
  email: string
  /** One line under the name, set in Company details. */
  slogan?: string
}

export interface InvoiceSettingsProps {
  bankAccount?: string
  orgNumber?: string
  /** The workshop's VAT number, printed where a design switches its line on. */
  vatNumber?: string
  paymentTerms?: string
  footerNote?: string
  showBankAccount?: boolean
  showOrgNumber?: boolean
  /** Print each line with tax included, and say how much of the subtotal is tax. */
  lineItemsInclTax?: boolean
  dueDays?: number
  currencyCode?: string
  currencyFormat?: 'symbol' | 'code'
  unitSystem?: string
  dateFormat?: string
  /** How a time of day is written where the sheet prints one: '12h' or '24h'. */
  timeFormat?: string
  timezone?: string
}

export interface PaymentSummary {
  totalPaid: number
  payments: {
    amount: number
    /** The day in the workshop's date format, with English month names. */
    date: string
    /** When it was paid, so the document can name the month in its own language. */
    paidAt?: Date | string
    method: string
  }[]
}

export interface ImageAttachment {
  fileName: string
  dataUri: string
  description?: string
}

export interface OtherAttachment {
  fileName: string
  fileType: string
}
