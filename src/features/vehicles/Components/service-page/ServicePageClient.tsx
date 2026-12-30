'use client'

import { ShopFeeProvider } from '@/features/settings/Components/ShopFeeContext'
import { LineTaxProvider } from '@/features/settings/Components/LineTaxContext'
import {
  useTaxOfferValue,
  WorkshopTaxOfferProvider,
} from '@/features/settings/Components/WorkshopTaxOffer'
import { TAX_APPLIES_TO_ALL } from '@/lib/taxable-lines'
import { DocumentLockBanner } from '@/components/document-lock-banner'
import { setInvoiceEditUnlocked } from '@/features/settings/Actions/documentLockActions'
import { InvoiceDesignMenu } from './InvoiceDesignMenu'
import { PayCodeButton } from './PayCodeButton'
import type { WorkOrderStatusOption } from '@/features/work-order-statuses/Lib/stages'
import { memo, useState, useCallback, useMemo, useRef, useEffect, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { sendInvoiceEmail } from '@/features/email/Actions/emailActions'
import {
  updateServiceRecordTitle,
  updateServiceStatus,
} from '@/features/vehicles/Actions/serviceActions'
import { useConfirm } from '@/components/confirm-dialog'
import { SendDocumentDialog } from '@/features/messaging/Components/SendDocumentDialog'
import { useTranslations } from 'next-intl'

import { ImageCarousel } from '../service-detail/ImageCarousel'
import { ShareDialog } from '../service-detail/ShareDialog'
import { NotifyCustomerDialog } from '@/components/notify-customer-dialog'
import { PdfPreviewDialog } from '@/components/pdf-preview-dialog'
import { SupplierInvoiceDialog } from '@/features/inventory/Components/SupplierInvoiceDialog'
import {
  jobLinesFromInvoice,
  type ReviewedInvoiceLine,
} from '@/features/inventory/Lib/invoiceJobLines'
import { InventoryPickerDialog } from '../service-edit/InventoryPickerDialog'
import { BarcodeScannerDialog } from '@/components/barcode-scanner-dialog'
import { useHardwareScanner } from '@/hooks/use-hardware-scanner'
import { useSaveShortcut } from '@/hooks/use-save-shortcut'
import { useStableCallback } from '@/hooks/use-stable-callback'
import { lookupPartByBarcode } from '@/features/inventory/Actions/lookupPartByBarcode'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { CalendarIcon, AlertTriangle, Loader2 } from 'lucide-react'
import { deleteFinding } from '@/features/vehicles/Actions/findingActions'
import { updateServiceRecord } from '@/features/vehicles/Actions/serviceActions'
import { getSmsTemplates } from '@/features/sms/Actions/smsActions'
import { SMS_TEMPLATE_DEFAULTS, interpolateSmsTemplate } from '@/lib/sms-templates'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { LaborPresetPickerDialog } from '@/features/labor-presets/Components/LaborPresetPickerDialog'
import type { LaborPresetOption } from './service-page-types'
import { StatusReportList } from '@/features/status-reports/Components/StatusReportList'
import { ServiceHeaderActions } from './ServiceHeaderActions'
import { CancelInvoiceDialog, type CancelInvoiceRequest } from './CancelInvoiceDialog'
import { CancelledInvoiceBanner } from './CancelledInvoiceBanner'
import { ViewOnlyBanner } from './ViewOnlyBanner'
import {
  EInvoiceStatusLines,
  sentEInvoiceOf,
  useJobEInvoices,
} from '@/features/einvoice/Components/EInvoiceStatusLines'
import { useCancelNotices } from '@/features/einvoice/Components/useCancelNotices'
import { cancelServiceRecord } from '@/features/vehicles/Actions/cancelServiceRecord'
import { isCancelled } from '@/features/work-order-statuses/Lib/stages'
import { invoiceWentOut } from '@/features/invoices/Lib/issuedInvoice'
import { refundableAmount } from '@/features/invoices/Lib/cancelInvoice'

import { useServiceFormState } from './useServiceFormState'
import { useServiceActions } from './useServiceActions'
import { ObservationsManager, type ObservationsControls } from './ObservationsManager'
import { FaultCodesJobProvider } from '@/features/fault-codes/Components/FaultCodesOnJob'
import type { ServicePageClientProps, ServiceTab } from './service-page-types'
import { WorkOrderLayoutProvider } from '@/components/work-order-layout-context'
import { track } from '@/lib/analytics'
import { LaborAddedBanner } from './LaborAddedBanner'
import { ChangedElsewhereBanner } from './ChangedElsewhereBanner'
import { LeaveUnsavedDialog } from './LeaveUnsavedDialog'
import { useLiveRecord } from '@/features/realtime/hooks'
import { PresenceChips } from '@/features/realtime/Components/PresenceChips'
import { ModernDetails } from './modern/ModernDetails'
import { useCustomerReferenceEnabled } from '@/components/customer-reference-context'
import { referenceMissing } from '@/features/customer-reference/Lib/reference'
import { ModernHero as ModernHeroBase } from './modern/ModernHero'
import { revealRequiredMeters } from '@/features/meters/Lib/requiredMetersReveal'
import type { WorkOrderJobProps, WorkOrderSidebarProps } from './modern/details-props'
import {
  costFieldsForPrice,
  isPriceOverridden,
  lineTotal,
  NO_MARKUP_TIERS,
  resolvePartPrice,
} from '@/features/inventory/Lib/partPricing'
import { vehicleName } from '@/lib/vehicle-name'
import { useDateSettings } from '@/components/date-settings-context'
import { useFormatDate } from '@/lib/use-format-date'
import { addDaysToDayKey, dayKeyToLocalDate, workshopTodayKey } from '@/lib/workshop-datetime'

export type { ServicePageClientProps, BoardTechnicianOption } from './service-page-types'

/**
 * Memoized, with the handlers below kept stable for it: the form's state
 * lives in this component, so it renders on every keystroke in a line, and
 * the header shows nothing of what is typed there.
 */
/** The scan button is only there while AI is on, so the dialog never has to say why not. */
const INVOICE_SCAN_AVAILABLE = { available: true, reason: null, canEditSettings: false } as const

const ModernHero = memo(ModernHeroBase)

export function ServicePageClient({
  record,
  vehicleId,
  organizationId,
  lockState,
  canUnlock,
  currencyCode,
  unitSystem,
  warrantyTexts,
  tireHotelEnabled = false,
  onlinePayments = false,
  workOrderStatuses = [],
  canAddStatus = false,
  canSetPaymentTerms = false,
  canSetCustomer = false,
  canTakePayment = false,
  canEdit = true,
  videoCall = { link: null, providers: [] },
  tireThresholds,
  defaultTaxRate,
  taxEnabled,
  defaultLaborRate,
  shopFee = null,
  lineTax = { selective: false, applies: TAX_APPLIES_TO_ALL },
  taxOffer = null,
  initialData,
  inventoryParts,
  initialVehicle,
  boardTechnicians = [],
  workBays = [],
  orgMembers = [],
  currentUserName,
  imageAttachmentsForManager,
  dropoffAttachments = [],
  conditionMap,
  videoAttachments,
  documentAttachments,
  maxImagesPerService,
  maxDiagnosticsPerService,
  maxDocumentsPerService,
  laborPresets = [],
  smsEnabled = false,
  emailEnabled = false,
  telegramEnabled = false,
  aiEnabled = false,
  aiTranscription = false,
  dictationMode = 'choice',
  defaultDueDays = 0,
  promisedDefaultTimes,
  defaultMarkupPercent = 0,
  markupAppliesToInventory = false,
  markupTiers = NO_MARKUP_TIERS,
  purchaseTaxPercent = null,
  statusReports = [],
  initialTab,
  findings = [],
  faultCodes = { connected: false, seenBefore: {} },
  openObservations = [],
  notificationHistory = [],
  designOptions = [],
  designFollowsName = null,
  designPinnedAt = null,
  designFollowsRule = null,
  jobClock = { entries: [], viewerTechnicianIds: [], canEdit: false, timeZone: 'UTC' },
}: ServicePageClientProps) {
  const t = useTranslations('service')
  const tInvoice = useTranslations('inventory.supplierInvoice')
  const cancelNotices = useCancelNotices()
  const router = useRouter()

  // An invoice that went out is cancelled rather than deleted, and a
  // cancelled one is final: the page reads as locked and offers neither.
  // Set the moment the cancel succeeds, so the page locks before the refresh
  // brings the new status back.
  const [cancelledHere, setCancelledHere] = useState(false)
  const cancelled = isCancelled(record.status) || cancelledHere
  const wentOut = invoiceWentOut({
    issuedAt: record.issuedAt ? new Date(record.issuedAt) : null,
    sentAt: record.sentAt ? new Date(record.sentAt) : null,
    manuallyPaid: record.manuallyPaid,
    payments: record.payments ?? [],
  })
  const removal: 'delete' | 'cancel' | 'none' = cancelled ? 'none' : wentOut ? 'cancel' : 'delete'
  const invoiceLocked = lockState.locked || cancelled
  // Somebody who may only read jobs gets the page as a locked invoice draws
  // it, and without the parts that stay live there: status, booking, files,
  // sending. Every one of those would be refused.
  const viewOnly = !canEdit
  const pageLocked = invoiceLocked || viewOnly
  const [showCancelDialog, setShowCancelDialog] = useState(false)
  // The job's e-invoices, read again after a send or a cancel.
  const [eInvoiceVersion, setEInvoiceVersion] = useState(0)
  const { rows: eInvoices } = useJobEInvoices(record.id, eInvoiceVersion)
  const refreshEInvoices = () => setEInvoiceVersion((v) => v + 1)
  const sentEInvoice = sentEInvoiceOf(eInvoices)

  // Counter sales carry the customer directly; vehicle jobs resolve it via the vehicle.
  const customer = record.customer ?? record.vehicle?.customer ?? null

  // The customer's reference / PO, for a workshop that uses the field. The
  // box saves on its own; the page keeps what it holds so that sending the
  // invoice can be stopped here, with a reason, before the server refuses it.
  const referenceEnabled = useCustomerReferenceEnabled()
  const tReference = useTranslations('service.reference')
  const referenceTextRef = useRef(record.customerReference ?? '')
  const savedReference = record.customerReference ?? ''
  useEffect(() => {
    referenceTextRef.current = savedReference
  }, [savedReference])
  const checkReference = useCallback(() => {
    if (
      !referenceMissing(referenceEnabled, { customerReference: referenceTextRef.current }, customer)
    ) {
      return true
    }
    toast.error(tReference('requiredToInvoice'))
    document.getElementById('customerReference')?.focus()
    return false
  }, [referenceEnabled, customer, tReference])

  const validTabs: ServiceTab[] = ['details', 'images', 'video', 'documents', 'statusReports']
  const resolvedInitialTab =
    initialTab && validTabs.includes(initialTab as ServiceTab)
      ? (initialTab as ServiceTab)
      : 'details'

  const [requestedTab, setRequestedTab] = useState<ServiceTab>(resolvedInitialTab)

  // The overhauled page edits the title in its header, outside the form, so
  // the page holds it and the form carries it as a hidden field. It follows a
  // title saved elsewhere only when the form state takes it (adoptedFields):
  // a rename the server refused is still this page's, waiting to be saved.
  const [title, setTitle] = useState(record.title)
  // Bumped by "Take payment" in the money bar and by "Unpaid" in the header:
  // the payments form opens and scrolls into view.
  const [paymentSignal, setPaymentSignal] = useState(0)
  const takePayment = useCallback(() => setPaymentSignal((n) => n + 1), [])

  // One view per work order opened.
  useEffect(() => {
    track('work_order:page_view')
  }, [record.id])
  // The page has no tabs: photos, video, documents and status reports are all
  // on the job itself. A link with `?tab=` lands on the page with that
  // section open or scrolled to.
  const isFileTab =
    requestedTab === 'images' || requestedTab === 'video' || requestedTab === 'documents'
  // A link to this record with another tab (feedback on a status report, say)
  // changes only the query, so the page is not remounted and has to follow it.
  useEffect(() => {
    setRequestedTab(resolvedInitialTab)
  }, [resolvedInitialTab])

  // Date check dialog state
  const [showDateCheck, setShowDateCheck] = useState(false)
  const dateCheckResolveRef = useRef<((proceed: boolean) => void) | null>(null)
  // The workshop's day, not the UTC one: in Auckland at 05:00 the UTC day is
  // still yesterday. The Dates are local midnights for the pickers.
  const { timezone } = useDateSettings()
  const todayKey = workshopTodayKey(timezone)
  const today = dayKeyToLocalDate(todayKey)
  const suggestedDueDate =
    defaultDueDays > 0 ? dayKeyToLocalDate(addDaysToDayKey(todayKey, defaultDueDays)) : today
  const [pendingInvoiceDate, setPendingInvoiceDate] = useState<Date>(today)
  const [pendingDueDate, setPendingDueDate] = useState<Date>(suggestedDueDate)
  const [updatingDates, setUpdatingDates] = useState(false)
  const [customizingDates, setCustomizingDates] = useState(false)

  // The picked days, in the workshop's date format.
  const { formatDay: formatDate } = useFormatDate()
  const toISODate = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

  const areDatesExpired = useMemo(() => {
    const invoiceDateStr = initialData.invoiceDate
    const dueDateStr = initialData.invoiceDueDate
    const todayStr = workshopTodayKey(timezone)
    const invoiceExpired = invoiceDateStr ? invoiceDateStr < todayStr : false
    const dueExpired = dueDateStr ? dueDateStr < todayStr : false
    return invoiceExpired || dueExpired
  }, [initialData.invoiceDate, initialData.invoiceDueDate, timezone])

  const formState = useServiceFormState({
    vehicleId,
    initialData,
    defaultTaxRate,
    currentUserName,
    record,
    locked: pageLocked,
    shopFee,
    taxApplies: lineTax.applies,
    markupTiers,
  })

  const adoptedTitle = formState.adoptedFields.title
  useEffect(() => {
    if (adoptedTitle) setTitle(String(adoptedTitle.value ?? ''))
  }, [adoptedTitle])

  // Anything that happens to this job somewhere else: a technician billing
  // their time from the app, marking it complete in the bay, or the person at
  // the next desk saving it. Every write reaches here, because every write
  // announces itself (lib/realtime), rather than each feature having to
  // remember to. The page reads the job again and the form state decides what
  // to do with it: a status moves the bar at once, a line of work waits for
  // the banner below while somebody is typing.
  useLiveRecord('serviceRecord', record.id)

  const checkDates = useCallback(async () => {
    if (!areDatesExpired || formState.paymentStatus === 'paid') return true
    // Show current (expired) dates so user sees what's wrong
    setPendingInvoiceDate(
      initialData.invoiceDate ? new Date(initialData.invoiceDate + 'T00:00:00') : today
    )
    setPendingDueDate(
      initialData.invoiceDueDate ? new Date(initialData.invoiceDueDate + 'T00:00:00') : today
    )
    setShowDateCheck(true)
    return new Promise<boolean>((resolve) => {
      dateCheckResolveRef.current = resolve
    })
  }, [
    areDatesExpired,
    formState.paymentStatus,
    initialData.invoiceDate,
    initialData.invoiceDueDate,
  ])

  const handleBarcodeScan = useCallback(
    async (barcode: string) => {
      const result = await lookupPartByBarcode(barcode)
      if (result.success && result.data) {
        const part = result.data
        // Same rule as the inventory picker — opt-in markup applies to
        // inventory parts too. Scanning a part must price it identically to
        // picking it, so both go through resolvePartPrice.
        const { unitPrice, markupPercent } = resolvePartPrice(part, {
          defaultMarkupPercent,
          markupAppliesToInventory,
          markupTiers,
        })
        formState.dirtySetPartItems((prev) => [
          {
            partNumber: part.partNumber || '',
            name: part.name,
            quantity: 1,
            unit: part.unit ?? null,
            category: part.category ?? null,
            unitPrice,
            total: lineTotal(1, unitPrice),
            unitCost: part.unitCost,
            costTaxPercent: part.costTaxPercent ?? null,
            markupPercent,
            priceOverridden: isPriceOverridden({
              unitCost: part.unitCost,
              markupPercent,
              unitPrice,
            }),
            inventoryPartId: part.id,
          },
          ...prev,
        ])
        toast.success(t('parts.partFound', { name: part.name }))
      } else {
        toast.error(t('parts.partNotFound', { barcode }))
      }
    },
    [formState, t, defaultMarkupPercent, markupAppliesToInventory, markupTiers]
  )

  useHardwareScanner({ onScan: handleBarcodeScan, enabled: !viewOnly })

  const [showInvoiceScan, setShowInvoiceScan] = useState(false)
  // Onto the open job like any typed line, so nothing is stored until it is saved.
  const handleInvoiceLines = (lines: ReviewedInvoiceLine[]) => {
    const added = jobLinesFromInvoice(lines, {
      defaultMarkupPercent,
      markupTiers,
      purchaseTaxPercent,
    })
    formState.dirtySetPartItems((prev) => [...prev, ...added])
    toast.success(tInvoice('addedToJob', { count: added.length }))
  }

  // Notify customer
  const statusTemplateKeys: Record<string, string> = {
    'in-progress': SETTING_KEYS.SMS_TEMPLATE_STATUS_IN_PROGRESS,
    'waiting-parts': SETTING_KEYS.SMS_TEMPLATE_STATUS_WAITING_PARTS,
    completed: SETTING_KEYS.SMS_TEMPLATE_STATUS_READY,
  }
  const [showPdfPreview, setShowPdfPreview] = useState(false)
  const [showWorkOrderPreview, setShowWorkOrderPreview] = useState(false)
  const [showNotifyDialog, setShowNotifyDialog] = useState(false)
  const [notifyMessage, setNotifyMessage] = useState('')
  const [notifySubject, setNotifySubject] = useState('')

  const handleNotifyCustomer = useCallback(async () => {
    if (!customer) return
    const templateKey =
      statusTemplateKeys[formState.status] || SETTING_KEYS.SMS_TEMPLATE_STATUS_READY
    const tplResult = await getSmsTemplates()
    const tplData = tplResult.success && tplResult.data ? tplResult.data : null
    const tpl = tplData?.templates[templateKey] || SMS_TEMPLATE_DEFAULTS[templateKey] || ''
    const vehicle = record.vehicle ? `${vehicleName(record.vehicle)}` : record.title
    const message = interpolateSmsTemplate(tpl, {
      customer_name: customer.name,
      vehicle,
      company_name: tplData?.companyName || '',
      current_user: tplData?.currentUser || '',
    })
    setNotifyMessage(message)
    setNotifySubject(tplData?.notify.statusSubject ?? t('invoice.statusEmailSubject'))
    setShowNotifyDialog(true)
  }, [formState.status, customer, record.vehicle, record.title, t]) // eslint-disable-line react-hooks/exhaustive-deps

  // One of the workshop's own statuses asked for the customer to be told. The
  // message is the status's own, or a plain one naming it; either way it opens
  // in the dialog to be read and changed before anything is sent.
  const handleNotifyForStatus = useCallback(
    async (option: WorkOrderStatusOption) => {
      if (!customer) return
      const tplResult = await getSmsTemplates()
      const tplData = tplResult.success && tplResult.data ? tplResult.data : null
      const vehicle = record.vehicle ? `${vehicleName(record.vehicle)}` : record.title
      const message = interpolateSmsTemplate(
        // Read raw: the text carries {tokens} of its own, which are filled in
        // below and are not message arguments.
        option.messageTemplate?.trim() ||
          (
            tplData?.notify.customStatusMessage ?? String(t.raw('customStatus.defaultMessage'))
          ).replace('{status}', option.name),
        {
          customer_name: customer.name,
          vehicle,
          company_name: tplData?.companyName || '',
          current_user: tplData?.currentUser || '',
        }
      )
      setNotifyMessage(message)
      setNotifySubject(tplData?.notify.statusSubject ?? t('invoice.statusEmailSubject'))
      setShowNotifyDialog(true)
    },
    [customer, record.vehicle, record.title, t]
  )

  // Observations state
  const tf = useTranslations('vehicles.findings')
  const [addingObservations, setAddingObservations] = useState(false)
  const otherObsCount = openObservations.filter((o) => o.serviceRecordId !== record.id).length
  const obsControlsRef = useRef<ObservationsControls | null>(null)

  const handleAddObservationsToWorkOrder = async (selectedIds: string[]) => {
    const selected = openObservations.filter((o) => selectedIds.includes(o.id))
    if (selected.length === 0) return
    setAddingObservations(true)
    // The lines go on the work order before anything leaves the vehicle, so
    // the form counts as changed from the start and no observation is lost:
    // not when the person leaves while the removals are out, and not when a
    // removal went through but its answer never arrived.
    const newItems = selected.map((o) => ({
      description: `${o.description}${o.notes ? ` - ${o.notes}` : ''}`,
      hours: 0,
      rate: 0,
      total: 0,
      pricingType: 'hourly' as const,
    }))
    formState.dirtySetLaborItems((prev) => [...newItems, ...prev])
    // An action that cannot reach the server throws instead of answering.
    const results = await Promise.all(selected.map((o) => deleteFinding(o.id).catch(() => null)))
    // A refusal is certain: the vehicle kept the observation, so its line
    // comes off again. A removal that was never answered may have happened,
    // so its line stays and the person is told to look at the vehicle.
    const refused = new Set<object>(
      newItems.filter((_, i) => {
        const r = results[i]
        return r !== null && !r.success
      })
    )
    const unanswered = results.filter((r) => r === null).length
    if (refused.size > 0) {
      formState.dirtySetLaborItems((prev) => prev.filter((item) => !refused.has(item)))
    }
    const added = selected.length - refused.size
    if (added > 0) toast.success(tf('observationsAdded', { count: added }))
    if (refused.size > 0) {
      const refusal = results.find((r) => r && !r.success)?.error
      toast.error(
        tf('observationsAddFailed', { count: refused.size }),
        refusal ? { description: refusal } : undefined
      )
    }
    if (unanswered > 0) toast.error(tf('observationsMayRemain', { count: unanswered }))
    router.refresh()
    setAddingObservations(false)
  }

  const handleSelectPreset = (preset: LaborPresetOption) => {
    const newItems = preset.items.map((item) => ({
      description: item.description,
      hours: item.hours,
      rate: item.rate > 0 ? item.rate : item.pricingType === 'service' ? 0 : defaultLaborRate,
      total:
        item.hours *
        (item.rate > 0 ? item.rate : item.pricingType === 'service' ? 0 : defaultLaborRate),
      pricingType: (item.pricingType as 'hourly' | 'service') || 'hourly',
    }))
    formState.dirtySetLaborItems((prev) => [...newItems, ...prev])

    if (preset.parts?.length) {
      const newParts = preset.parts.map((part) => ({
        name: part.name,
        partNumber: part.partNumber || '',
        quantity: part.quantity,
        unit: part.unit ?? null,
        category: part.category ?? null,
        unitPrice: part.unitPrice,
        total: lineTotal(part.quantity, part.unitPrice),
        // The cost of the linked stock item, so the job's margin is real.
        ...costFieldsForPrice(part.unitCost, part.unitPrice),
        costTaxPercent: part.costTaxPercent ?? null,
        inventoryPartId: part.inventoryPartId || '',
      }))
      formState.dirtySetPartItems((prev) => [...newParts, ...prev])
    }
  }

  const actions = useServiceActions({
    record,
    vehicleId,
    currencyCode,
    formState,
  })

  const confirmComplete = useConfirm()

  /**
   * Run after the invoice has gone to the customer, by email or by link.
   *
   * Sending is what the "lock when sent" rule keys off, so the page is
   * re-rendered to pick up the lock rather than leaving the banner to appear
   * on the next reload. It is also the moment a job is in practice finished,
   * and an invoice that locks while still marked pending leaves the work board
   * showing work nobody is doing. The status is not changed silently, since
   * plenty of shops invoice up front.
   */
  const handleInvoiceSent = useCallback(async () => {
    router.refresh()
    if (formState.status === 'completed') return

    const ok = await confirmComplete({
      title: t('invoice.markCompletedTitle'),
      description: t('invoice.markCompletedDescription'),
      confirmLabel: t('invoice.markCompletedConfirm'),
    })
    if (!ok) return

    const result = await updateServiceStatus(record.id, 'completed')
    if (result.success) {
      // Already persisted by updateServiceStatus, so this must not dirty the
      // form: the invoice may have locked on the same send.
      formState.setStatus('completed')
      router.refresh()
    } else if (result.requiredMeters) {
      toast.error(result.error)
      // Answered by the person; the box takes the focus once the question has closed.
      revealRequiredMeters(record.id, result.requiredMeters, { focus: true })
    }
  }, [router, confirmComplete, formState, record.id, t])

  // An issued invoice prints from the design it was frozen with. An owner or
  // admin can move it to another, which changes the look and nothing the
  // invoice says. Offered only while the sheet is actually frozen: a reopened
  // one already follows the live design, so there is nothing to change.
  const canChangeIssuedDesign = canUnlock && designPinnedAt !== null

  useSaveShortcut(() => {
    if (formState.hasUnsavedChanges) return actions.saveNow()
  })

  const previewInvoice = async () => {
    // No expired-dates prompt here: previewing is just looking, and the
    // check still runs on download, email, and share.
    if (formState.hasUnsavedChanges) await actions.saveNow()
    setShowPdfPreview(true)
  }

  const shareInvoice = async () => {
    if (!checkReference()) return
    if (!(await checkDates())) return
    if (formState.hasUnsavedChanges) await actions.saveNow()
    actions.setShowShareDialog(true)
  }

  // Status reports are a section under the job, outside the form. Built once
  // per change of what they show, so the files card they sit in is not drawn
  // again on every keystroke elsewhere on the page.
  const reportsVehicleName = formState.vehicleName
  const statusReportList = useMemo(
    () => (
      <StatusReportList
        serviceRecordId={record.id}
        organizationId={organizationId}
        vehicleName={reportsVehicleName}
        customer={
          customer
            ? {
                id: customer.id,
                name: customer.name,
                email: customer.email,
                phone: customer.phone,
                telegramChatId: customer.telegramChatId || null,
              }
            : null
        }
        smsEnabled={smsEnabled}
        emailEnabled={emailEnabled}
        telegramEnabled={telegramEnabled}
        initialReports={statusReports}
      />
    ),
    [
      record.id,
      organizationId,
      reportsVehicleName,
      customer,
      smsEnabled,
      emailEnabled,
      telegramEnabled,
      statusReports,
    ]
  )
  const statusReportsSection = useMemo(
    () => ({ count: statusReports.length, list: statusReportList }),
    [statusReports.length, statusReportList]
  )

  // What can be done with the job as a whole, drawn in the header. Each
  // handler keeps its identity and runs its latest version, so the header is
  // drawn again only when what it shows changes.
  const onDownloadPDF = useStableCallback(async () => {
    // The question about old dates offers to change them.
    if (!viewOnly && !(await checkDates())) return
    if (formState.hasUnsavedChanges) await actions.saveNow()
    actions.handleDownloadPDF()
  })
  const onPreviewPDF = useStableCallback(previewInvoice)
  // The sheet says the job as it stands, so what has been typed goes in first.
  const onPrintWorkOrder = useStableCallback(async () => {
    if (formState.hasUnsavedChanges) await actions.saveNow()
    setShowWorkOrderPreview(true)
  })
  const onDelete = useStableCallback(actions.handleDelete)
  const onCancelInvoice = useStableCallback(() => setShowCancelDialog(true))
  const confirmCancel = async (request: CancelInvoiceRequest) => {
    // A request that never reaches the server throws instead of answering.
    const result = await cancelServiceRecord({ recordId: record.id, ...request }).catch(() => null)
    if (result?.success) {
      setShowCancelDialog(false)
      // Taken here, not only from the refresh: the form keeps its own status
      // while edits are unsaved, and would go on offering the stepper.
      setCancelledHere(true)
      formState.setStatus('cancelled')
      toast.success(t('cancelInvoice.done'))
      cancelNotices.creditNote(result.data?.creditNote)
      refreshEInvoices()
      router.refresh()
    } else {
      toast.error(
        cancelNotices.refusal(result?.error) || result?.error || t('cancelInvoice.failed')
      )
    }
  }
  // Opened from "Send by email" on an e-invoice that did not go: email it is.
  const [sendPreferEmail, setSendPreferEmail] = useState(false)
  const openSendDialog = async (preferEmail: boolean) => {
    if (!checkReference()) return
    if (!(await checkDates())) return
    if (formState.hasUnsavedChanges) await actions.saveNow()
    setSendPreferEmail(preferEmail)
    actions.setShowEmailDialog(true)
  }
  const onShowEmail = useStableCallback(() => openSendDialog(false))
  const onSendByEmail = useStableCallback(() => openSendDialog(true))
  const onShowShare = useStableCallback(shareInvoice)
  const onNotifyCustomer = useStableCallback(handleNotifyCustomer)
  const meetingUrl = videoCall.link?.url ?? null
  const hasCustomer = !!customer
  const headerDownloading = actions.downloading
  const headerSaving = formState.loading
  const headerUnsaved = formState.hasUnsavedChanges
  const headerSaved = formState.showSaved
  const heroActions = useMemo(
    () => (
      <>
        <PresenceChips kind="serviceRecord" id={record.id} className="mr-1" />
        <ServiceHeaderActions
          showSave={!viewOnly}
          viewOnly={viewOnly}
          meetingUrl={meetingUrl}
          downloading={headerDownloading}
          saving={headerSaving}
          hasUnsavedChanges={headerUnsaved}
          showSaved={headerSaved}
          onDownloadPDF={onDownloadPDF}
          onPreviewPDF={onPreviewPDF}
          onPrintWorkOrder={onPrintWorkOrder}
          onDelete={onDelete}
          removal={removal}
          onCancelInvoice={onCancelInvoice}
          onShowEmail={onShowEmail}
          onShowShare={onShowShare}
          onNotifyCustomer={onNotifyCustomer}
          hasCustomer={hasCustomer}
          designMenu={
            canChangeIssuedDesign && !cancelled && !viewOnly ? (
              <InvoiceDesignMenu recordId={record.id} designFollowsName={designFollowsName} />
            ) : undefined
          }
        />
      </>
    ),
    [
      record.id,
      meetingUrl,
      headerDownloading,
      headerSaving,
      headerUnsaved,
      headerSaved,
      onDownloadPDF,
      onPreviewPDF,
      onPrintWorkOrder,
      onDelete,
      removal,
      onCancelInvoice,
      onShowEmail,
      onShowShare,
      onNotifyCustomer,
      hasCustomer,
      canChangeIssuedDesign,
      cancelled,
      viewOnly,
      designFollowsName,
    ]
  )
  const onTitleChange = useStableCallback((next: string) => {
    setTitle(next)
    // Saved the moment the field is left, on its own, not with the
    // form's autosave five seconds later: a rename followed by the
    // back arrow inside those seconds was lost. Only a refused save
    // marks the form dirty, so the ordinary path can try again.
    void updateServiceRecordTitle(record.id, next).then((result) => {
      if (result.success) {
        // The server's title now: a later rename elsewhere replaces it.
        formState.acknowledgeSavedFields({ title: next })
        formState.flashSaved()
      } else {
        toast.error(result.error || t('page.failedUpdate'))
        formState.markDirty()
      }
    })
  })

  // The invoice's link as a code for the customer at the desk. One element,
  // drawn wherever a payment is taken: beside "Record payment" and on the
  // money bar.
  // Making the code makes a public link, which is a change to the job.
  const payCode =
    onlinePayments && !viewOnly ? (
      <PayCodeButton
        serviceRecordId={record.id}
        organizationId={organizationId}
        publicToken={record.publicToken ?? null}
        balance={formState.balanceDue}
        currencyCode={currencyCode}
        beforeFirstShare={checkReference}
      />
    ) : null

  // Handlers for the memoized sections of the body: the same function on
  // every render, or each keystroke would draw every section again.
  const { setShowPresetPicker, setShowBarcodeScanner } = formState
  const onOpenPresets = useCallback(() => setShowPresetPicker(true), [setShowPresetPicker])
  const onScanBarcode = useCallback(() => setShowBarcodeScanner(true), [setShowBarcodeScanner])
  const onScanInvoice = useCallback(() => setShowInvoiceScan(true), [])
  const onAddFinding = useCallback(() => obsControlsRef.current?.onAddFinding(), [])
  const onEditFinding = useCallback<NonNullable<WorkOrderJobProps['onEditFinding']>>(
    (f) => obsControlsRef.current?.onEditFinding(f),
    []
  )
  const onShowExistingObservations = useCallback(
    () => obsControlsRef.current?.onShowExistingObservations(),
    []
  )
  const onAddFindingForConcern = useCallback(
    (concernId: string) => obsControlsRef.current?.onAddFinding(concernId),
    []
  )
  const onReferenceChange = useCallback((reference: string) => {
    referenceTextRef.current = reference
  }, [])

  // The page's body in two halves: the job itself, and the sidebar beside it.
  const jobProps: WorkOrderJobProps = {
    formState,
    actions,
    record,
    tireSet: record.tireSet ?? null,
    tireHotelEnabled,
    tireThresholds,
    unitSystem,
    currencyCode,
    defaultLaborRate,
    inventoryParts,
    defaultMarkupPercent,
    markupAppliesToInventory,
    markupTiers,
    purchaseTaxPercent,
    hasPresets: laborPresets.length > 0,
    onOpenPresets,
    onScanBarcode,
    onScanInvoice: aiEnabled ? onScanInvoice : undefined,
    aiEnabled,
    vehicleId,
    findings,
    onAddFinding,
    onEditFinding,
    openObservationsCount: otherObsCount,
    onShowExistingObservations,
    jobClock,
    locked: pageLocked,
    payCode,
    onReferenceChange,
  }

  const sidebarProps: WorkOrderSidebarProps = {
    videoCall,
    smsEnabled,
    emailEnabled,
    telegramEnabled,
    formState,
    actions,
    record,
    vehicleId,
    organizationId,
    currencyCode,
    unitSystem,
    warrantyTexts,
    taxEnabled,
    initialVehicle,
    boardTechnicians,
    workBays,
    orgMembers,
    notificationHistory,
    designOptions,
    designFollowsName,
    designFollowsRule,
    paymentTermsDays: defaultDueDays,
    canSetPaymentTerms,
    promisedDefaultTimes,
  }

  const tTaxOffer = useTranslations('service.taxOffer')
  const taxOfferValue = useTaxOfferValue({
    offer: taxOffer,
    kind: 'workOrder',
    id: record.id,
    locked: pageLocked,
    finished: formState.status === 'completed',
    taxRate: formState.taxRate,
    saveFirst: async () => {
      if (formState.isDirty()) await formState.saveNow()
      // The save ends a render before the page hears of it.
      await new Promise((resolve) => setTimeout(resolve, 0))
      return !formState.isDirty()
    },
    unsavedMessage: tTaxOffer('saveFirst'),
  })

  const { concerns } = formState
  const savedConcerns = useMemo(
    () =>
      concerns.filter(
        (c): c is { id: string; description: string; sortOrder: number } =>
          Boolean(c.id) && Boolean(c.description.trim())
      ),
    [concerns]
  )

  // One object while nothing in it changes: every part and labour line reads
  // it, and a new one on each render drew them all again.
  const untaxedDocument = formState.taxRate <= 0
  const lineTaxValue = useMemo(() => ({ ...lineTax, untaxedDocument }), [lineTax, untaxedDocument])

  return (
    <ShopFeeProvider value={shopFee}>
      <LineTaxProvider value={lineTaxValue}>
        <WorkshopTaxOfferProvider value={taxOfferValue}>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ModernHero
              record={record}
              status={formState.status}
              paymentStatus={formState.paymentStatus}
              warranty={formState.warranty}
              actions={heroActions}
              title={title}
              onTitleChange={onTitleChange}
              type={record.vehicle ? formState.type : undefined}
              onTypeChange={formState.dirtySetType}
              locked={pageLocked}
              // Not on a locked invoice: the header offers nothing there.
              onTakePayment={canTakePayment && !invoiceLocked ? takePayment : undefined}
            />

            <LaborAddedBanner
              count={formState.laborAddedElsewhere.length}
              parts={formState.partsAddedElsewhere.length}
              onShow={() => {
                formState.applyLaborAddedElsewhere()
                formState.applyPartsAddedElsewhere()
              }}
            />

            <ChangedElsewhereBanner
              kept={formState.changedElsewhere.kept}
              replaced={formState.changedElsewhere.replaced}
              onDismiss={formState.dismissChangedElsewhere}
            />

            <CancelInvoiceDialog
              open={showCancelDialog}
              onOpenChange={setShowCancelDialog}
              invoiceNumber={record.invoiceNumber}
              paid={refundableAmount({ ...record, payments: record.payments ?? [] })}
              creditNote={
                sentEInvoice
                  ? { buyerName: sentEInvoice.buyerName, amount: sentEInvoice.amount }
                  : null
              }
              onConfirm={confirmCancel}
            />

            <LeaveUnsavedDialog
              open={formState.blockedLeave !== null}
              reason={formState.blockedLeave?.reason ?? null}
              onStay={formState.stayOnPage}
              onLeave={formState.leaveWithoutSaving}
            />

            {viewOnly && (
              <div className="shrink-0 px-4 pt-3">
                <ViewOnlyBanner />
              </div>
            )}
            {cancelled && (
              <div className="shrink-0 px-4 pt-3">
                <CancelledInvoiceBanner invoiceNumber={record.invoiceNumber} />
              </div>
            )}
            {eInvoices.length > 0 && (
              <div className="shrink-0 px-4 pt-3">
                <fieldset disabled={viewOnly} className="contents">
                  <EInvoiceStatusLines
                    recordId={record.id}
                    rows={eInvoices}
                    onChanged={refreshEInvoices}
                    onSendByEmail={() => void onSendByEmail()}
                  />
                </fieldset>
              </div>
            )}
            {!cancelled && (lockState.locked || lockState.unlockedAt) && (
              <div className="shrink-0 px-4 pt-3">
                <DocumentLockBanner
                  state={lockState}
                  kind="invoice"
                  canUnlock={canUnlock}
                  onSetUnlocked={(unlocked) => setInvoiceEditUnlocked(record.id, unlocked)}
                />
              </div>
            )}

            <WorkOrderLayoutProvider value={true}>
              <MaybeFaultCodes
                info={faultCodes}
                vehicleId={vehicleId}
                serviceRecordId={record.id}
                locked={pageLocked}
                // Saved concerns only, as for findings.
                concerns={savedConcerns}
              >
                <ModernDetails
                  {...jobProps}
                  {...sidebarProps}
                  workOrderStatuses={workOrderStatuses}
                  canAddStatus={canAddStatus}
                  canSetCustomer={canSetCustomer}
                  paymentSignal={paymentSignal}
                  onTakePayment={viewOnly && !canTakePayment ? undefined : takePayment}
                  viewOnly={viewOnly}
                  onNotifyForStatus={handleNotifyForStatus}
                  locked={pageLocked}
                  lockedLabel={t('invoice.lockedFieldsetLabel')}
                  form={{
                    id: 'service-record-form',
                    ref: formState.formRef,
                    onSubmit: actions.handleSubmit,
                    onInput: formState.markDirty,
                  }}
                  files={{
                    images: imageAttachmentsForManager,
                    dropoff: dropoffAttachments,
                    conditionMap,
                    videos: videoAttachments,
                    documents: documentAttachments,
                    maxImages: maxImagesPerService,
                    maxDiagnostics: maxDiagnosticsPerService,
                    maxDocuments: maxDocumentsPerService,
                    // A link with `?tab=` opens that tab here.
                    initialTab:
                      isFileTab || requestedTab === 'statusReports' ? requestedTab : undefined,
                    statusReports: statusReportsSection,
                  }}
                  onPreviewInvoice={previewInvoice}
                  onSendToCustomer={viewOnly ? undefined : shareInvoice}
                  title={title}
                  aiTranscription={aiTranscription}
                  dictationMode={dictationMode}
                  onAddFindingForConcern={onAddFindingForConcern}
                  scrollToFiles={isFileTab || requestedTab === 'statusReports'}
                />
              </MaybeFaultCodes>
              {vehicleId && (
                <ObservationsManager
                  vehicleId={vehicleId}
                  serviceRecordId={record.id}
                  openObservations={openObservations}
                  onAddObservations={handleAddObservationsToWorkOrder}
                  addingObservations={addingObservations}
                  // Saved concerns only: a row still being typed has no id yet, so
                  // there is nothing a finding could point at.
                  concerns={savedConcerns}
                  onControlsReady={(c) => {
                    obsControlsRef.current = c
                  }}
                />
              )}
            </WorkOrderLayoutProvider>

            <InventoryPickerDialog
              open={formState.showInventoryPicker}
              onOpenChange={formState.setShowInventoryPicker}
              inventoryParts={inventoryParts}
              currencyCode={currencyCode}
              onSelectPart={(part) => formState.dirtySetPartItems((prev) => [part, ...prev])}
              defaultMarkupPercent={defaultMarkupPercent}
              markupAppliesToInventory={markupAppliesToInventory}
              markupTiers={markupTiers}
              vehicle={record.vehicle}
            />

            <LaborPresetPickerDialog
              open={formState.showPresetPicker}
              onOpenChange={formState.setShowPresetPicker}
              laborPresets={laborPresets}
              onSelectPreset={handleSelectPreset}
            />

            <BarcodeScannerDialog
              open={formState.showBarcodeScanner}
              onOpenChange={formState.setShowBarcodeScanner}
              onScan={handleBarcodeScan}
              title={t('parts.scanTitle')}
            />

            <SupplierInvoiceDialog
              open={showInvoiceScan}
              onOpenChange={setShowInvoiceScan}
              target="job"
              currencyCode={currencyCode}
              purchaseTaxPercent={purchaseTaxPercent}
              availability={INVOICE_SCAN_AVAILABLE}
              onAddToJob={handleInvoiceLines}
            />

            <ImageCarousel
              images={formState.imageAttachments}
              currentIndex={actions.carouselIndex}
              onClose={() => actions.setCarouselIndex(null)}
              onChangeIndex={actions.setCarouselIndex}
            />

            <PdfPreviewDialog
              open={showPdfPreview}
              onOpenChange={setShowPdfPreview}
              url={`/api/protected/services/${record.id}/pdf`}
            />

            <PdfPreviewDialog
              open={showWorkOrderPreview}
              onOpenChange={setShowWorkOrderPreview}
              url={`/api/protected/services/${record.id}/work-order-pdf`}
            />

            <SendDocumentDialog
              open={actions.showEmailDialog}
              onOpenChange={actions.setShowEmailDialog}
              kind="invoice"
              documentId={record.id}
              shareUrl={
                record.publicToken
                  ? `${typeof window !== 'undefined' ? window.location.origin : ''}/share/invoice/${organizationId}/${record.publicToken}`
                  : null
              }
              customer={customer}
              sendEmail={(email, message, attachPdf) =>
                sendInvoiceEmail({
                  serviceRecordId: record.id,
                  recipientEmail: email,
                  message,
                  attachPdf,
                })
              }
              // Deliberately not awaited: the dialog should say "sent" the
              // moment it is, not sit behind the "mark completed" confirmation
              // that handleInvoiceSent may raise.
              onSent={() => {
                refreshEInvoices()
                void handleInvoiceSent()
              }}
              onEInvoiceRecorded={refreshEInvoices}
              preferEmail={sendPreferEmail}
            />

            <ShareDialog
              open={actions.showShareDialog}
              onOpenChange={actions.setShowShareDialog}
              recordId={record.id}
              organizationId={organizationId}
              initialToken={record.publicToken}
              onSent={handleInvoiceSent}
            />

            {customer && (
              <>
                <NotifyCustomerDialog
                  open={actions.showPaymentNotifyDialog}
                  onOpenChange={actions.setShowPaymentNotifyDialog}
                  customer={customer}
                  vehicle={record.vehicle}
                  defaultMessage={actions.paymentNotifyMessage}
                  emailSubject={actions.paymentNotifySubject || t('invoice.emailSubject')}
                  smsEnabled={smsEnabled}
                  emailEnabled={emailEnabled}
                  relatedEntityType="service-record"
                  relatedEntityId={record.id}
                />
                <NotifyCustomerDialog
                  open={showNotifyDialog}
                  onOpenChange={setShowNotifyDialog}
                  customer={customer}
                  vehicle={record.vehicle}
                  defaultMessage={notifyMessage}
                  emailSubject={notifySubject}
                  smsEnabled={smsEnabled}
                  emailEnabled={emailEnabled}
                  relatedEntityType="service-record"
                  relatedEntityId={record.id}
                />
              </>
            )}

            {/* Expired dates check dialog */}
            <Dialog
              open={showDateCheck}
              onOpenChange={(open) => {
                if (!open) {
                  dateCheckResolveRef.current?.(false)
                  dateCheckResolveRef.current = null
                  setCustomizingDates(false)
                }
                setShowDateCheck(open)
              }}
            >
              <DialogContent className="sm:max-w-sm">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-amber-500" />
                    {t('page.datesExpiredTitle')}
                  </DialogTitle>
                  <DialogDescription>{t('page.datesExpiredDescription')}</DialogDescription>
                </DialogHeader>

                {!customizingDates ? (
                  <div className="flex flex-col gap-2 pt-2">
                    <Button
                      disabled={updatingDates}
                      onClick={async () => {
                        if (updatingDates) return
                        const nowKey = workshopTodayKey(timezone)
                        const now = dayKeyToLocalDate(nowKey)
                        const due = dayKeyToLocalDate(
                          addDaysToDayKey(nowKey, defaultDueDays > 0 ? defaultDueDays : 14)
                        )
                        setPendingInvoiceDate(now)
                        setPendingDueDate(due)
                        setUpdatingDates(true)
                        try {
                          await updateServiceRecord({
                            id: record.id,
                            invoiceDate: toISODate(now),
                            invoiceDueDate: toISODate(due),
                          })
                          setShowDateCheck(false)
                          dateCheckResolveRef.current?.(true)
                          dateCheckResolveRef.current = null
                          router.refresh()
                        } finally {
                          setUpdatingDates(false)
                        }
                      }}
                    >
                      {updatingDates && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      {t('page.datesExpiredUseToday')}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={updatingDates}
                      onClick={() => {
                        setShowDateCheck(false)
                        dateCheckResolveRef.current?.(true)
                        dateCheckResolveRef.current = null
                      }}
                    >
                      {t('page.datesExpiredProceed')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={updatingDates}
                      onClick={() => setCustomizingDates(true)}
                    >
                      {t('page.datesExpiredCustomize')}
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <Label className="text-xs">{t('basicInfo.invoiceDate')}</Label>
                        <Popover>
                          <PopoverTrigger asChild>
                            <Button
                              variant="outline"
                              className="w-full justify-start text-left font-normal h-9 text-sm"
                            >
                              <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                              <span suppressHydrationWarning>{formatDate(pendingInvoiceDate)}</span>
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0" align="start">
                            <Calendar
                              mode="single"
                              selected={pendingInvoiceDate}
                              onSelect={(d) => d && setPendingInvoiceDate(d)}
                            />
                          </PopoverContent>
                        </Popover>
                      </div>

                      <div className="space-y-1">
                        <Label className="text-xs">{t('basicInfo.invoiceDueDate')}</Label>
                        <Popover>
                          <PopoverTrigger asChild>
                            <Button
                              variant="outline"
                              className="w-full justify-start text-left font-normal h-9 text-sm"
                            >
                              <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                              <span suppressHydrationWarning>{formatDate(pendingDueDate)}</span>
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0" align="start">
                            <Calendar
                              mode="single"
                              selected={pendingDueDate}
                              onSelect={(d) => d && setPendingDueDate(d)}
                            />
                          </PopoverContent>
                        </Popover>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 pt-2">
                      <Button
                        disabled={updatingDates}
                        onClick={async () => {
                          if (updatingDates) return
                          setUpdatingDates(true)
                          try {
                            await updateServiceRecord({
                              id: record.id,
                              invoiceDate: toISODate(pendingInvoiceDate),
                              invoiceDueDate: toISODate(pendingDueDate),
                            })
                            setShowDateCheck(false)
                            setCustomizingDates(false)
                            dateCheckResolveRef.current?.(true)
                            dateCheckResolveRef.current = null
                            router.refresh()
                          } finally {
                            setUpdatingDates(false)
                          }
                        }}
                      >
                        {updatingDates && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {t('page.datesExpiredUpdate')}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={updatingDates}
                        onClick={() => setCustomizingDates(false)}
                      >
                        {t('page.datesExpiredBack')}
                      </Button>
                    </div>
                  </>
                )}
              </DialogContent>
            </Dialog>
          </div>
        </WorkshopTaxOfferProvider>
      </LineTaxProvider>
    </ShopFeeProvider>
  )
}

/**
 * The fault code tools exist on a job with a vehicle; a counter sale has no
 * vehicle to read a code from.
 */
function MaybeFaultCodes({
  info,
  vehicleId,
  serviceRecordId,
  concerns,
  locked,
  children,
}: {
  info: NonNullable<ServicePageClientProps['faultCodes']>
  vehicleId: string | null
  serviceRecordId: string
  concerns: { id: string; description: string }[]
  locked: boolean
  children: ReactNode
}) {
  if (!vehicleId) return <>{children}</>
  return (
    <FaultCodesJobProvider
      info={info}
      vehicleId={vehicleId}
      serviceRecordId={serviceRecordId}
      concerns={concerns}
      locked={locked}
    >
      {children}
    </FaultCodesJobProvider>
  )
}
