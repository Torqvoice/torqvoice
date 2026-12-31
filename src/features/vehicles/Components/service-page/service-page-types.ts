import type { MarkupTier } from '@/features/inventory/Lib/partPricing'
import type { ConditionMarkData } from '@/features/condition-map/Lib/marks'
import type { MarkType } from '@/features/condition-map/Lib/markTypes'
import type { ShopFeeConfig } from '@/features/settings/Lib/shopFee'
import type { LineTaxSettings } from '@/features/settings/Lib/workshopTax'
import type { WorkOrderStatusOption } from '@/features/work-order-statuses/Lib/stages'
import type { DesignAutoRule } from '@/features/invoice-designer/Lib/designRules'
import type { JobClock } from '@/features/time-tracking/Actions/timeClockActions'
import type { ServiceVideoCall } from '@/features/integrations/Actions/integrationActions'
import type { LockState } from '@/lib/document-lock'
import type { ServicePartInput, ServiceLaborInput } from '@/features/vehicles/Schema/serviceSchema'
import type { ServiceDetail } from '../service-detail/types'
import type { InitialData, InventoryPartOption } from '../service-edit/form-types'
import type { WarrantyTexts } from '@/lib/warranty'
import type { LaborPresetOption } from '@/features/labor-presets/Components/LaborPresetPickerDialog'
import type { FaultCodesJobInfo } from '@/features/fault-codes/Components/FaultCodesOnJob'

export interface BoardTechnicianOption {
  id: string
  name: string
  userId?: string | null
  color?: string | null
  /** Minutes in the technician's working day. */
  dailyCapacity?: number | null
  /** What they are good at, in the workshop's words. */
  skills?: string | null
}

export interface WorkBayOption {
  id: string
  name: string
}

export interface OrgMemberOption {
  id: string
  name: string | null
  email: string
}

export interface Attachment {
  id: string
  fileName: string
  fileUrl: string
  fileType: string
  fileSize: number
  category: string
  description: string | null
  includeInInvoice: boolean
  createdAt: Date
}

export interface ServicePageClientProps {
  record: ServiceDetail
  vehicleId: string | null
  organizationId: string
  /**
   * Whether the invoice may still be edited; see src/lib/document-lock.ts.
   * Required rather than defaulted: a call site that forgot to wire it would
   * render a locked invoice as editable, which is the trap this exists to
   * close.
   */
  lockState: LockState
  /** Owners and admins can reopen a locked invoice. */
  canUnlock: boolean
  currencyCode: string
  unitSystem: 'metric' | 'imperial'
  /** The workshop's stock warranty texts, for the warranty panel to fill in. */
  warrantyTexts: WarrantyTexts
  defaultTaxRate: number
  taxEnabled: boolean
  /** What a new labor line starts at: the customer's own rate, else the workshop's. */
  defaultLaborRate: number
  /** The workshop's rate, which presets are saved with. */
  workshopLaborRate: number
  /** The workshop's shop fee, for re-pricing a percentage one as lines change. */
  shopFee?: ShopFeeConfig | null
  /** How the workshop taxes its lines; every line taxed when left out. */
  lineTax?: LineTaxSettings
  /** Set when the job could be put on the workshop's tax; see workshopTaxOffer. */
  taxOffer?: { rate: number; currentRate: number } | null
  initialData: InitialData
  inventoryParts: InventoryPartOption[]
  initialVehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
  } | null
  boardTechnicians?: BoardTechnicianOption[]
  workBays?: WorkBayOption[]
  orgMembers?: OrgMemberOption[]
  currentUserName: string
  imageAttachmentsForManager: Attachment[]
  /** Photos of the car as it arrived, kept apart from the job's photos. */
  dropoffAttachments?: Attachment[]
  /**
   * The vehicle's condition map, for the drop-off card. Absent for a counter
   * sale. The linked inspection's marks count as this visit's.
   */
  conditionMap?: {
    vehicleId: string
    bodyType: string | null
    marks: ConditionMarkData[]
    /** The workshop's kinds of mark, in the reader's language. */
    types: MarkType[]
    linkedInspectionId: string | null
    /** When the job was opened: marks from a visit opened later are not its history. */
    openedAt: Date | string
    /** When its invoice went out as the customer's copy, or null while it has not. */
    sentAt: string | null
    /** The job's own answer for its invoice, or null to follow the design. */
    onInvoice: boolean | null
    /** What the invoice design does for every invoice. */
    byDesign: boolean
  }
  videoAttachments: Attachment[]
  documentAttachments: Attachment[]
  maxImagesPerService: number
  maxDiagnosticsPerService: number
  maxDocumentsPerService: number
  laborPresets?: LaborPresetOption[]
  smsEnabled?: boolean
  emailEnabled?: boolean
  telegramEnabled?: boolean
  aiEnabled?: boolean
  /** The connected AI vendor can turn speech into text, so dictation goes through it. */
  aiTranscription?: boolean
  /** Whether dictation is always the speech model, or each person may pick the browser instead. */
  dictationMode?: 'ai' | 'choice'
  /** Gates the "Store tires" action, by plan and by the org's own switch. */
  tireHotelEnabled?: boolean
  /** A payment vendor is connected, so the shared invoice can be paid online. */
  onlinePayments?: boolean
  /** The workshop's own statuses, for the menus on the status stepper. */
  workOrderStatuses?: WorkOrderStatusOption[]
  /** The viewer may change settings, so the status menus offer to add a status. */
  canAddStatus?: boolean
  /** The viewer can open the invoice settings and change them, so the due date links there. */
  canSetPaymentTerms?: boolean
  /** The viewer may edit vehicles, so an empty Customer box offers to add one. */
  canSetCustomer?: boolean
  /** The viewer may record payments, so the header's "Unpaid" opens the payment form. */
  canTakePayment?: boolean
  /** The viewer may change jobs. Without it the page only shows this one. */
  canEdit?: boolean
  /** The work order's video call, and the connected services that could add one. */
  videoCall?: ServiceVideoCall
  /** The workshop's tread limits, so a set checked in here grades correctly. */
  tireThresholds?: { summerReplace: number; winterReplace: number; warnMargin: number }
  defaultDueDays?: number
  /** What a promise to the customer defaults to on each weekday; see WorkOrderSidebarProps. */
  promisedDefaultTimes?: string[]
  defaultMarkupPercent?: number
  markupAppliesToInventory?: boolean
  /** The workshop's markup matrix; empty when it uses one markup. */
  markupTiers?: MarkupTier[]
  /** The workshop's purchase tax; new part lines add it to the net price typed. */
  purchaseTaxPercent?: number | null
  statusReports?: {
    id: string
    title: string | null
    message: string | null
    status: string
    videoUrl: string | null
    videoFileName?: string | null
    createdAt: string
    publicToken: string
    expiresAt: string | null
    customerFeedback: string | null
    feedbackAt: string | null
    sentVia: string | null
    sentAt: string | null
  }[]
  /** A section to open or scroll to, from a link's `?tab=` query (see ServiceTab). */
  initialTab?: string
  /** The workshop's saved invoice designs, for the picker on the invoice. */
  designOptions?: { id: string; name: string }[]
  /** What the invoice's "default" design resolves to, when it has a name. */
  designFollowsName?: string | null
  /** When the sheet was frozen, ISO, while it prints from that copy. */
  designPinnedAt?: string | null
  /** The rule that picked the default design, when a rule did. */
  designFollowsRule?: DesignAutoRule | null
  /** Every stretch anyone has clocked on this job, for the panel beside labor. */
  jobClock?: JobClock
  findings?: {
    id: string
    description: string
    severity: string
    status: string
    notes: string | null
    faultCode?: string | null
    faultStatus?: string | null
    faultModule?: string | null
    faultMeaning?: string | null
    faultMeaningSource?: string | null
    resolvedServiceRecord?: { id: string; title: string } | null
  }[]
  /** Fault codes on this job: whether codes can be typed in, and which were read before. */
  faultCodes?: FaultCodesJobInfo
  openObservations?: {
    id: string
    description: string
    severity: string
    notes: string | null
    serviceRecordId: string | null
  }[]
  notificationHistory?: {
    id: string
    body: string
    status: string
    createdAt: string
    toNumber: string
  }[]
}

export type {
  ServicePartInput,
  ServiceLaborInput,
  ServiceDetail,
  InitialData,
  InventoryPartOption,
  LaborPresetOption,
}

/**
 * The sections a link may ask for with `?tab=`. The page has no tabs of its
 * own any more; `details` is the page as it opens, the rest open or scroll
 * to the files card. Links in notifications and status reports still send them.
 */
export type ServiceTab = 'details' | 'images' | 'video' | 'documents' | 'statusReports'
