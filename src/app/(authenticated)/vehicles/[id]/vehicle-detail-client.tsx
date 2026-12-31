'use client'

import type { ServerBatch } from '@/components/infinite-list/use-infinite-rows'
import { VehicleMeters } from '@/features/meters/Components/VehicleMeters'
import { VehicleEquipment } from '@/features/equipment/Components/VehicleEquipment'
import type { VehicleEquipmentView } from '@/features/equipment/Lib/equipment.server'
import type { MeterTypeView, VehicleMeterView } from '@/features/meters/Lib/meters.server'
import {
  type RecordCustomField,
  useRecordCustomFieldRows,
} from '@/features/custom-fields/Components/RecordCustomFields'
import { DEFAULT_CURRENCY_CODE } from '@/lib/currencies'
import { useDebouncedSearch } from '@/hooks/use-debounced-search'
import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useFormatDate } from '@/lib/use-format-date'
import { useDateSettings } from '@/components/date-settings-context'
import { inspectionTone } from '@/features/vehicles/Lib/inspectionTone'
import { reminderUrgency } from '@/features/vehicles/Lib/reminderUrgency'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ButtonGroup, ButtonGroupSeparator } from '@/components/ui/button-group'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useGlassModal } from '@/components/glass-modal'
import { VehicleForm } from '@/features/vehicles/Components/VehicleForm'
import { NoteForm } from '@/features/vehicles/Components/NoteForm'
import { ReminderForm } from '@/features/vehicles/Components/ReminderForm'
import { appointmentHref } from '@/features/calendar/Lib/appointmentLink'
import {
  type VehicleAppointment,
  VehicleAppointments,
} from '@/features/vehicles/Components/VehicleAppointments'
import { FindingForm } from '@/features/vehicles/Components/FindingForm'
import { VehicleSafetyPanel } from '@/features/vehicles/Components/VehicleSafetyPanel'
import { VehicleActivityFeed, type FeedFilter } from './vehicle-activity-feed'
import type { VehicleGlance } from '@/features/vehicles/Actions/getVehicleGlance'
import { quoteStatusLabel } from '@/features/quotes/Lib/quoteStatus'
import type { VehicleJobWarning } from '@/features/vehicles/Lib/vehicleJobWarnings'
import { type NoteBatch, NotesTable, type NoteRow } from './notes-table'
import { type FindingBatch, type FindingRow, FindingsTable } from './findings-table'
import {
  VehicleTireSets,
  type VehicleTireSet,
} from '@/features/tire-hotel/Components/VehicleTireSets'
import { toast } from 'sonner'
import { deleteNote, toggleNotePin } from '@/features/vehicles/Actions/noteActions'
import { toggleReminder, deleteReminder } from '@/features/vehicles/Actions/reminderActions'
import { deleteFinding } from '@/features/vehicles/Actions/findingActions'
import { createServiceRecord } from '@/features/vehicles/Actions/serviceActions'
import { unarchiveVehicle } from '@/features/vehicles/Actions/unarchiveVehicle'
import { deleteVehicle } from '@/features/vehicles/Actions/deleteVehicle'
import {
  dismissMaintenance,
  undismissMaintenance,
} from '@/features/vehicles/Actions/dismissMaintenance'
import { ArchiveVehicleDialog } from '@/features/vehicles/Components/ArchiveVehicleDialog'
import {
  aiSummarizeVehicleHistory,
  aiGetCommonIssues,
  aiClearMessage,
} from '@/features/ai/Actions/aiActions'
import { AI_MESSAGE_TYPES } from '@/features/ai/constants'
import { AskAiSheet } from '@/features/ai/Components/AskAiSheet'
import { IncludedAiNotice, useAiSurface } from '@/features/ai/Components/IncludedAi'
import { handleGated } from '@/components/upgrade-gate'
import { useFormatCurrency } from '@/components/currency-settings-context'
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  LayoutList,
  Download,
  Search,
  StickyNote,
  Camera,
  Ship,
  ArchiveRestore,
  ArrowLeft,
  Bell,
  Car,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  EyeOff,
  FileText,
  Sparkles,
  Loader2,
  MoreVertical,
  Pencil,
  Pin,
  Plus,
  Trash2,
  Undo2,
  Wrench,
  X,
} from 'lucide-react'
import { NewInspectionDialog } from '@/features/inspections/Components/NewInspectionDialog'
import { NewQuoteDialog } from '@/features/quotes/Components/NewQuoteDialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useFormatter, useTranslations } from 'next-intl'
import { useConfirm } from '@/components/confirm-dialog'
import { useServiceType } from '@/components/service-type-context'
import { formatTypeKey } from '@/features/vehicles/Lib/typeKey'
import { useTypeKeyEnabled } from '@/components/type-key-context'
import { useFleetNumberEnabled } from '@/components/fleet-number-context'
import { sanitizeHtml } from '@/lib/sanitize-html'
import { PlateChip } from '@/components/plate-chip'
import {
  useSwitchVehiclePageLayout,
  useVehiclePageBackHint,
} from '@/features/vehicles/Components/VehiclePageLayoutSwitch'
import { FeatureHint } from '@/components/feature-hint'
import { CopyValue } from '@/components/copy-value'
import { StatusLamp, type LampTone } from '@/components/status-lamp'
import { cn } from '@/lib/utils'
import { vehicleName as vehicleNameOf } from '@/lib/vehicle-name'
import { fileNameFromDisposition } from '@/lib/content-disposition'

interface PaginatedServices {
  records: {
    id: string
    title: string
    description: string | null
    type: string
    status: string
    cost: number
    mileage: number | null
    serviceDate: Date
    startDateTime: Date | null
    invoiceDate: Date | null
    shopName: string | null
    techName: string | null
    totalAmount: number
    invoiceNumber: string | null
    warrantyMonths: number | null
    warrantyMileage: number | null
    warrantyExpiresAt: Date | null
    warrantyNotes: string | null
    _count: { partItems: number; laborItems: number; attachments: number }
    laborItems?: { description: string }[]
    partItems?: { name: string }[]
    customStatus?: { name: string; color: string } | null
  }[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

interface VehicleDetail {
  id: string
  make: string
  model: string
  year: number
  vin: string | null
  licensePlate: string | null
  color: string | null
  mileage: number
  fuelType: string | null
  transmission: string | null
  engineSize: string | null
  engineCode: string | null
  hsn: string | null
  tsn: string | null
  /** Null for a workshop that has the fleet number switched off. */
  fleetNumber?: string | null
  /** The workshop's own fields for the vehicle; none unless it defined some. */
  customFields?: RecordCustomField[]
  purchaseDate: Date | null
  purchasePrice: number | null
  imageUrl: string | null
  isArchived: boolean
  archiveReason: string | null
  soldReportedAt?: Date | null
  customerId: string | null
  customer: {
    id: string
    name: string
    company: string | null
    email: string | null
    phone: string | null
  } | null
  inspectionStatus?: {
    dueAt: Date | null
    lastAt: Date | null
    source: string
    checkedAt: Date | null
    registered: boolean | null
  } | null
  serviceRecords: {
    id: string
    cost: number
    totalAmount: number
    serviceDate?: Date
    startDateTime?: Date | null
    invoiceDate?: Date | null
  }[]
  /** Every work order added up; `serviceRecords` holds only the latest ten. */
  lifetimeSpend?: number
  reminders: {
    id: string
    title: string
    description: string | null
    dueDate: Date | null
    hasDueTime?: boolean
    dueMileage: number | null
    isCompleted: boolean
    createdAt: Date
  }[]
  aiMessages: { type: string; content: string; updatedAt: Date }[]
  _count: {
    serviceRecords: number
    notes: number
    reminders: number
    findings: number
  }
}

interface QuoteRecord {
  id: string
  quoteNumber: string | null
  title: string
  status: string
  totalAmount: number
  createdAt: Date
  validUntil: Date | null
  customer: { id: string; name: string } | null
}

function findingTone(severity: string): LampTone {
  if (severity === 'urgent') return 'red'
  if (severity === 'needs_work') return 'amber'
  return 'slate'
}

/** Overdue is red, inside thirty days amber, further out a plain grey. */
const INSPECTION_LAMP: Record<ReturnType<typeof inspectionTone>, LampTone> = {
  overdue: 'red',
  soon: 'amber',
  later: 'slate',
}

/** A note's text without its markup, for a short preview. */
function plainText(html: string) {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

/**
 * True only once `on` has stayed true for `delay` ms. A wait the server answers
 * quickly shows no spinner at all, rather than one that flickers.
 */
function useDelayedFlag(on: boolean, delay = 300) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!on) {
      setShown(false)
      return
    }
    const timer = setTimeout(() => setShown(true), delay)
    return () => clearTimeout(timer)
  }, [on, delay])
  return shown
}

const FUEL_VALUES = new Set(['gasoline', 'diesel', 'electric', 'hybrid', 'other'])
const TRANSMISSION_VALUES = new Set(['automatic', 'manual', 'cvt'])

type CommonIssue = {
  title: string
  description: string
  cost: string
  risk: string
  severity?: number
}

/** The stored common-issues answer: the list, the raw text if it is not JSON, or null. */
function parseCommonIssues(content: string | undefined): CommonIssue[] | string | null {
  if (!content) return null
  try {
    const raw = content.replace(/^```json?\n?|\n?```$/g, '').trim()
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as CommonIssue[]) : content
  } catch {
    return content
  }
}

const NO_WARNINGS: VehicleJobWarning[] = []
/** Quote statuses that still need an answer from the customer or the workshop. */
const WAITING_QUOTE = new Set(['draft', 'sent', 'changes_requested'])
type AdderId = 'workOrder' | 'quote' | 'inspection' | 'note' | 'finding' | 'reminder'
type VehicleTab = 'all' | 'services' | 'quotes' | 'inspections' | 'notes' | 'reminders' | 'findings'
/**
 * What the add button adds on each list. Every tab has an entry: the type
 * makes leaving one out an error, so the button cannot follow some tabs and
 * not others.
 */
const ADDS_ON_TAB: Record<VehicleTab, AdderId> = {
  all: 'workOrder',
  services: 'workOrder',
  quotes: 'quote',
  inspections: 'inspection',
  notes: 'note',
  findings: 'finding',
  reminders: 'reminder',
}

/** A value in the panel that opens what it stands for: underlined like the owner's name. */
const RAIL_LINK =
  'underline decoration-muted-foreground/60 underline-offset-4 transition-colors hover:decoration-foreground'
/** How many notes the panel lists before it points at the full list. */
const NOTES_IN_RAIL = 8

/**
 * One line of the vehicle's details. Where the vehicle can be edited the whole
 * line opens the edit form on that detail: the value is the button a keyboard
 * reaches, and a click anywhere on the line does the same. What sits in
 * `after` (the copy button) keeps its own click.
 */
function DetailRow({
  label,
  onEdit,
  editTitle,
  after,
  children,
}: {
  label: string
  onEdit?: () => void
  editTitle: string
  after?: ReactNode
  children: ReactNode
}) {
  if (!onEdit) {
    return (
      <>
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="flex min-w-0 items-center gap-1">
          {children}
          {after}
        </dd>
      </>
    )
  }
  return (
    <div
      className="col-span-2 -mx-1.5 -my-1 grid cursor-pointer grid-cols-subgrid rounded-md px-1.5 py-1 transition-colors hover:bg-muted/60"
      onClick={onEdit}
    >
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          title={editTitle}
          onClick={(e) => {
            e.stopPropagation()
            onEdit()
          }}
          className="flex min-w-0 cursor-pointer rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {children}
        </button>
        {after && (
          <span className="flex items-center" onClick={(e) => e.stopPropagation()}>
            {after}
          </span>
        )}
      </dd>
    </div>
  )
}

export function VehicleDetailClient({
  vehicle,
  paginatedServices,
  noteBatch,
  serviceSearch,
  currencyCode = DEFAULT_CURRENCY_CODE,
  unitSystem = 'imperial',
  predictionData,
  inspections,
  inspectionTemplates,
  quotes = [],
  aiEnabled = false,
  safetyAvailable = false,
  findingBatch,
  tireSets = [],
  jobWarnings = NO_WARNINGS,
  feedNotes,
  glance = null,
  appointments = [],
  meterTypes = [],
  vehicleMeters = [],
  equipment = null,
  today = '',
}: {
  vehicle: VehicleDetail
  paginatedServices: PaginatedServices
  /** The first batch of each list; the rest load as the list scrolls. */
  noteBatch: ServerBatch<NoteBatch>
  findingBatch: ServerBatch<FindingBatch>
  /** Empty unless the shop runs a tire hotel and this vehicle has sets in it. */
  tireSets?: VehicleTireSet[]
  /** The workshop's meters in use (empty while meters are off) and this vehicle's. */
  meterTypes?: MeterTypeView[]
  vehicleMeters?: VehicleMeterView[]
  /** The vehicle's equipment; null while equipment is off. */
  equipment?: VehicleEquipmentView | null
  /** Today on the workshop's calendar. */
  today?: string
  serviceSearch: string
  /** No longer read: the history is searched, not filtered by type. */
  serviceRecordType?: string
  /** Booking problems on the vehicle's open jobs: a technician away, a clash, a closed day. */
  jobWarnings?: VehicleJobWarning[]
  /** Every note for the feed, rather than the notes table's current page. */
  feedNotes?: NoteRow[]
  /** Last visit, next booking, what is owed; null for a role that may not read work orders. */
  glance?: VehicleGlance | null
  /** Coming appointments, then the last few; empty for a role that may not read the calendar. */
  appointments?: VehicleAppointment[]
  currencyCode?: string
  unitSystem?: 'metric' | 'imperial'
  predictionData?: {
    predictedMileage: number
    avgPerDay: number
    lastServiceMileage: number
    serviceInterval: number
    mileageSinceLastService: number
    status: 'overdue' | 'approaching' | 'ok' | null
    maintenanceDismissed: boolean
    confidencePercent: number
  } | null
  inspections?: {
    id: string
    status: string
    createdAt: Date
    completedAt: Date | null
    template: { id: string; name: string }
    items: { id: string; condition: string }[]
  }[]
  inspectionTemplates?: { id: string; name: string; isDefault: boolean }[]
  quotes?: QuoteRecord[]
  aiEnabled?: boolean
  /** A safety authority such as NHTSA is connected and this vehicle has a model to ask about. */
  safetyAvailable?: boolean
}) {
  const formatCurrency = useFormatCurrency()
  // Readings in the app's language (225 040, not the browser's 225,040), like the money beside them.
  const numberFormat = useFormatter()
  const formatNumber = (n: number) => numberFormat.number(n)
  const serviceType = useServiceType()
  const isMarine = serviceType === 'marine'
  const distUnit = isMarine ? 'hrs' : unitSystem === 'metric' ? 'km' : 'mi'
  const router = useRouter()
  const searchParams = useSearchParams()
  const { formatDate, formatDateTime } = useFormatDate()
  const t = useTranslations('vehicles.detail')
  const typeKeyEnabled = useTypeKeyEnabled()
  const fleetNumberEnabled = useFleetNumberEnabled()
  const ti = useTranslations('vehicles.inspections')
  const tr = useTranslations('vehicles.reminders')
  const tc = useTranslations('common.buttons')
  const tA11y = useTranslations('common.a11y')
  const confirm = useConfirm()

  const tq = useTranslations('vehicles.quotes')
  const tQuoteStatus = useTranslations('quotes.statusLabels')
  const tHeader = useTranslations('service.header')
  const tNotes = useTranslations('vehicles.notes')
  const tf = useTranslations('vehicles.findings')
  const tErr = useTranslations('common.errors')
  const tLayout = useTranslations('vehicles.detail.layout')
  const switchLayout = useSwitchVehiclePageLayout()
  const backHint = useVehiclePageBackHint()
  const tServices = useTranslations('vehicles.services')
  const tPlate = useTranslations('vehicles.plateLookup')
  const tForm = useTranslations('vehicles.form')
  // What the right-hand side shows: the history (all of it, or one kind), or
  // one of the lists that hang off the vehicle. `tab` keeps its old values so
  // links into the page from before still land in the right place.
  const validTabs = [
    'all',
    'services',
    'quotes',
    'inspections',
    'findings',
    'notes',
    'reminders',
  ] as const
  const tabParam = searchParams.get('tab')
  const activeTab = validTabs.includes(tabParam as (typeof validTabs)[number])
    ? (tabParam as (typeof validTabs)[number])
    : 'all'
  const isFeedView =
    activeTab === 'all' ||
    activeTab === 'services' ||
    activeTab === 'quotes' ||
    activeTab === 'inspections'

  // Where to return after leaving this page (e.g. arrived from a customer
  // page). Restricted to internal paths; tab changes preserve the param.
  const rawBack = searchParams.get('back')
  const backHref =
    rawBack && rawBack.startsWith('/') && !rawBack.startsWith('//') ? rawBack : '/vehicles'

  // The history's own scroll area, put back to the top when the view changes.
  const historyScroll = useRef<HTMLDivElement>(null)
  const handleTabChange = useCallback(
    (value: string) => {
      const params = new URLSearchParams(searchParams.toString())
      if (value === 'all') {
        params.delete('tab')
      } else {
        params.set('tab', value)
      }
      const query = params.toString()
      // Every view's data is already on the page, so switching is the page's
      // own business: the address follows for links and reloads, and Next
      // keeps useSearchParams in step, with no round trip to the server.
      window.history.replaceState(null, '', `/vehicles/${vehicle.id}${query ? `?${query}` : ''}`)
      historyScroll.current?.scrollTo({ top: 0 })
    },
    [searchParams, vehicle.id]
  )
  const modal = useGlassModal()
  const [showEditForm, setShowEditForm] = useState(false)
  // The box the edit form opens on, when it is opened from one of the details.
  const [editFocus, setEditFocus] = useState<string | null>(null)
  const editDetail = (field: string | null) => {
    setEditFocus(field)
    setShowEditForm(true)
  }
  const [showNoteForm, setShowNoteForm] = useState(false)
  const [editingNote, setEditingNote] = useState<NoteRow | undefined>()
  const [showReminderForm, setShowReminderForm] = useState(false)
  const [editingReminder, setEditingReminder] = useState<
    VehicleDetail['reminders'][number] | undefined
  >()
  const [showFindingForm, setShowFindingForm] = useState(false)
  const [editingFinding, setEditingFinding] = useState<FindingRow | undefined>()
  const [reminderFilter, setReminderFilter] = useState<'active' | 'completed' | 'all'>('active')
  const [showImage, setShowImage] = useState(false)
  const [selectedNote, setSelectedNote] = useState<NoteRow | null>(null)
  const [showArchiveDialog, setShowArchiveDialog] = useState(false)
  const [showNewQuoteDialog, setShowNewQuoteDialog] = useState(false)
  const [showNewInspection, setShowNewInspection] = useState(false)
  const [isDismissPending, startDismissTransition] = useTransition()
  const [aiSummaryLoading, setAiSummaryLoading] = useState(false)
  const [commonIssuesLoading, setCommonIssuesLoading] = useState(false)
  const [activeAiPanel, setActiveAiPanel] = useState<'summary' | 'issues' | null>(null)
  const aiSurface = useAiSurface(activeAiPanel)

  const storedSummary = vehicle.aiMessages.find((m) => m.type === AI_MESSAGE_TYPES.SUMMARY)
  const storedCommonIssues = vehicle.aiMessages.find(
    (m) => m.type === AI_MESSAGE_TYPES.COMMON_ISSUES
  )

  // An action that cannot reach the server throws instead of answering, and a
  // throw inside a transition replaces the page with the error screen, so it
  // is caught and reported the way a refusal is.
  const handleDismissMaintenance = () => {
    startDismissTransition(async () => {
      const result = await dismissMaintenance(vehicle.id).catch(() => null)
      if (!result?.success) toast.error(result?.error || t('maintenanceChangeError'))
    })
  }

  const handleUndismissMaintenance = () => {
    startDismissTransition(async () => {
      const result = await undismissMaintenance(vehicle.id).catch(() => null)
      if (!result?.success) toast.error(result?.error || t('maintenanceChangeError'))
    })
  }

  const { timezone } = useDateSettings()
  const getUrgency = (r: VehicleDetail['reminders'][number]) =>
    reminderUrgency(r, vehicle.mileage, timezone)
  const overdueCount = vehicle.reminders.filter((r) => getUrgency(r) === 'overdue').length

  const filteredReminders = vehicle.reminders.filter((r) => {
    if (reminderFilter === 'active') return !r.isCompleted
    if (reminderFilter === 'completed') return r.isCompleted
    return true
  })

  // Work orders are searched on the server (it reads concerns and diagnostic
  // notes too); the rest of the history is narrowed on the page.
  const [isSearching, startSearch] = useTransition()
  const showSearching = useDelayedFlag(isSearching)
  const {
    value: searchInput,
    setValue: setSearchInput,
    commitNow: commitSearch,
  } = useDebouncedSearch(serviceSearch, (term) => {
    const params = new URLSearchParams(searchParams.toString())
    if (term) params.set('search', term)
    else params.delete('search')
    params.delete('page')
    const query = params.toString()
    startSearch(() => {
      router.replace(`/vehicles/${vehicle.id}${query ? `?${query}` : ''}`, { scroll: false })
    })
  })

  const [isExporting, setIsExporting] = useState(false)
  // The menu closes on the click, so the export says what it is doing in a
  // toast instead: only once it has taken long enough to notice, and it
  // turns into the outcome when the file arrives.
  const handleExportPdf = async () => {
    if (isExporting) return
    setIsExporting(true)
    let toastId: string | number | undefined
    const slow = setTimeout(() => {
      toastId = toast.loading(t('exportPreparing'))
    }, 300)
    try {
      const res = await fetch(`/api/protected/vehicles/${vehicle.id}/service-history-pdf`)
      if (!res.ok) throw new Error('Failed to generate PDF')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download =
        fileNameFromDisposition(res.headers.get('Content-Disposition')) || 'service-history.pdf'
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      clearTimeout(slow)
      if (toastId !== undefined) toast.success(t('exportDone'), { id: toastId })
    } catch {
      clearTimeout(slow)
      toast.error(t('exportFailed'), toastId !== undefined ? { id: toastId } : undefined)
    } finally {
      setIsExporting(false)
    }
  }

  const vehicleName = `${vehicleNameOf(vehicle)}`
  const VehicleIcon = isMarine ? Ship : Car

  // Without a lifetime total from the server, the latest ten are the best guess.
  const lifetimeSpend =
    vehicle.lifetimeSpend ??
    vehicle.serviceRecords.reduce((sum, s) => sum + (s.totalAmount > 0 ? s.totalAmount : s.cost), 0)

  const openFindings = findingBatch.rows.filter((f) => f.status === 'open')
  // Three of these fit at the top of the page, so the overdue ones go first: one
  // that is due by mileage has no date and would otherwise come last.
  const activeReminders = vehicle.reminders
    .filter((r) => !r.isCompleted)
    .sort((a, b) => Number(getUrgency(b) === 'overdue') - Number(getUrgency(a) === 'overdue'))
  // An appointment with no job behind it is a booking too: "Next booking"
  // shows it when it comes before the next booked work order.
  const firstAppointment = appointments.find((a) => a.upcoming)
  const nextAppointment =
    firstAppointment &&
    (!glance?.nextBooking || new Date(firstAppointment.startAt) < new Date(glance.nextBooking))
      ? firstAppointment
      : null

  const optionLabel = (value: string | null, known: Set<string>) => {
    if (!value) return null
    const key = value.toLowerCase()
    return known.has(key) ? tForm(key as Parameters<typeof tForm>[0]) : value
  }
  const fuelLabel = optionLabel(vehicle.fuelType, FUEL_VALUES)
  const transmissionLabel = optionLabel(vehicle.transmission, TRANSMISSION_VALUES)
  // An archived vehicle is not edited, so its details are only read.
  const canEditDetails = !vehicle.isArchived
  // A workshop that uses the fleet number sees its line on every vehicle, with
  // "Add" while it is empty, so the number has an obvious place to go.
  const offerFleetNumber = fleetNumberEnabled && canEditDetails
  // Label, value, monospace, and the id of the box in the edit form.
  const specs = (
    [
      [tPlate('engine'), vehicle.engineSize, false, 'engineSize'],
      [tPlate('engineCode'), vehicle.engineCode, true, 'engineCode'],
      [tPlate('fuel'), fuelLabel, false, 'fuelType'],
      [tPlate('transmission'), transmissionLabel, false, 'transmission'],
      [tPlate('color'), vehicle.color, false, 'color'],
      [t('fleetNumber'), vehicle.fleetNumber ?? null, true, 'fleetNumber'],
      [
        t('typeKey'),
        typeKeyEnabled && (vehicle.hsn || vehicle.tsn)
          ? formatTypeKey(vehicle.hsn, vehicle.tsn)
          : null,
        true,
        'hsn',
      ],
    ] as [string, string | null, boolean, string][]
  ).filter(([, value, , field]) => Boolean(value) || (field === 'fleetNumber' && offerFleetNumber))
  // The workshop's own fields for the vehicle, under the built-in ones.
  const customRows = useRecordCustomFieldRows(vehicle.customFields)

  // The history's chips. Observations and reminders are lists of open items,
  // reached from the open items under the vehicle; while one is showing it
  // gets a chip of its own that leads back.
  const views: { id: (typeof validTabs)[number]; label: string; count: number; alert?: boolean }[] =
    [
      { id: 'all', label: t('feed.all'), count: 0 },
      { id: 'services', label: t('feed.workOrders'), count: vehicle._count.serviceRecords },
      { id: 'inspections', label: t('tabs.inspections'), count: inspections?.length ?? 0 },
      { id: 'quotes', label: t('tabs.quotes'), count: quotes.length },
      { id: 'notes', label: t('tabs.notes'), count: vehicle._count.notes },
    ]
  const listView =
    activeTab === 'findings'
      ? { label: t('tabs.findings'), count: vehicle._count.findings }
      : activeTab === 'reminders'
        ? { label: t('tabs.reminders'), count: vehicle._count.reminders }
        : null
  // Notes are about the car, not something that happened to it on a day, so
  // they sit with the vehicle instead of in its history, the pinned ones first.
  const railNotes = [...(feedNotes ?? noteBatch.rows)].sort(
    (a, b) => Number(b.isPinned) - Number(a.isPinned)
  )
  // What is waiting on somebody: a quote the customer has not answered, an
  // inspection nobody has finished.
  // The three things besides work that are added here, each from more than
  // one place: the button over the list, the menu beside it, the panel.
  const addNote = () => {
    setEditingNote(undefined)
    setShowNoteForm(true)
  }
  const addFinding = () => {
    setEditingFinding(undefined)
    setShowFindingForm(true)
  }
  const addReminder = () => {
    setEditingReminder(undefined)
    setShowReminderForm(true)
  }
  // Everything that can be added to a vehicle, in the order the menu lists
  // it. Each list names the one it holds, so the button over a list always
  // adds to that list; a tab added later does not compile until it says
  // which.
  const adders: {
    id: AdderId
    group: 'documents' | 'records'
    label: string
    icon: typeof Wrench
    href?: string
    run?: () => void
  }[] = [
    {
      id: 'workOrder',
      group: 'documents',
      label: t('newWorkOrder'),
      icon: Wrench,
      href: `/vehicles/${vehicle.id}/service/new`,
    },
    {
      id: 'quote',
      group: 'documents',
      label: t('addQuote'),
      icon: FileText,
      run: () => setShowNewQuoteDialog(true),
    },
    {
      id: 'inspection',
      group: 'documents',
      label: t('addInspection'),
      icon: ClipboardCheck,
      run: () => setShowNewInspection(true),
    },
    { id: 'note', group: 'records', label: tNotes('addNote'), icon: StickyNote, run: addNote },
    {
      id: 'finding',
      group: 'records',
      label: tf('addFinding'),
      icon: AlertTriangle,
      run: addFinding,
    },
    { id: 'reminder', group: 'records', label: tr('addReminder'), icon: Bell, run: addReminder },
  ]
  const primaryId = ADDS_ON_TAB[activeTab as VehicleTab] ?? 'workOrder'
  const primaryAdder = adders.find((adder) => adder.id === primaryId) ?? adders[0]
  const otherAdders = adders.filter((adder) => adder.id !== primaryAdder.id)

  // With one bill outstanding the amount opens it; with several, the table
  // marks each of them and the amount is the sum.
  const owedJobIds = Object.keys(glance?.owed ?? {})
  const waitingQuotes = quotes.filter((q) => WAITING_QUOTE.has(q.status))
  const openInspections = (inspections ?? []).filter((i) => i.status !== 'completed')

  const commonIssues = parseCommonIssues(storedCommonIssues?.content)
  const severityLabel = (s: number) => {
    if (s >= 5) return t('severityVeryCommon')
    if (s >= 4) return t('severityCommon')
    if (s >= 3) return t('severityModerate')
    if (s >= 2) return t('severityUncommon')
    return t('severityRare')
  }

  /** Asks first; the answer says whether the note is gone. */
  const handleDeleteNote = async (note: Pick<NoteRow, 'id' | 'title'>) => {
    const ok = await confirm({
      title: tNotes('deleteTitle'),
      subject: [{ label: note.title }],
      irreversible: true,
      confirmLabel: tc('delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return false
    const result = await deleteNote(note.id)
    if (result.success) {
      toast.success(t('noteDeleted'))
      router.refresh()
    } else {
      modal.open('error', tErr('error'), result.error || t('noteDeleteError'))
    }
    return result.success
  }

  const handleTogglePin = async (id: string) => {
    const result = await toggleNotePin(id)
    if (result.success) router.refresh()
    else toast.error(result.error || tNotes('saveError'))
  }

  const handleToggleReminder = async (id: string) => {
    const result = await toggleReminder(id)
    if (result.success) router.refresh()
    else toast.error(result.error || tr('saveError'))
  }

  const handleDeleteReminder = async (reminder: { id: string; title: string }) => {
    const ok = await confirm({
      title: tr('deleteTitle'),
      subject: [{ label: reminder.title }],
      irreversible: true,
      confirmLabel: tc('delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    const result = await deleteReminder(reminder.id)
    if (result.success) {
      toast.success(t('reminderDeleted'))
      router.refresh()
    } else {
      modal.open('error', tErr('error'), result.error || t('reminderDeleteError'))
    }
  }

  const handleDeleteFinding = async (finding: Pick<FindingRow, 'id' | 'description'>) => {
    const ok = await confirm({
      title: tf('deleteTitle'),
      subject: [{ label: finding.description }],
      irreversible: true,
      confirmLabel: tc('delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    const result = await deleteFinding(finding.id)
    if (result.success) {
      toast.success(tf('findingDeleted'))
      router.refresh()
    } else {
      modal.open('error', tErr('error'), result.error || tf('deleteError'))
    }
  }

  const [creatingWorkOrder, setCreatingWorkOrder] = useState(false)
  const handleCreateWorkOrderFromFindings = async (selectedFindings: FindingRow[]) => {
    setCreatingWorkOrder(true)
    const findingIds = selectedFindings.map((f) => f.id)
    const vehicleName = `${vehicleNameOf(vehicle)}`
    // An action that cannot reach the server throws instead of answering, so
    // it is caught and reported the way a refusal is.
    const result = await createServiceRecord({
      vehicleId: vehicle.id,
      title: `${vehicleName} - ${tf('sectionTitle')}`,
      type: 'repair',
      status: 'pending',
      laborItems: selectedFindings.map((f) => ({
        description: `${f.description}${f.notes ? ` - ${f.notes}` : ''}`,
        hours: 0,
        rate: 0,
        total: 0,
        pricingType: 'hourly' as const,
      })),
      subtotal: 0,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 0,
    }).catch(() => null)
    if (result?.success && result.data) {
      const newServiceId = result.data.id
      // Delete the observations that were added to the work order. The work
      // order is made either way; one the server kept is still open on the
      // vehicle, and the person is told rather than left to find it twice.
      const removed = await Promise.all(findingIds.map((id) => deleteFinding(id).catch(() => null)))
      if (removed.some((r) => !r?.success)) toast.error(tf('observationsNotRemoved'))
      router.push(`/vehicles/${vehicle.id}/service/${newServiceId}`)
    } else {
      modal.open('error', tErr('error'), result?.error || tf('workOrderFailed'))
      setCreatingWorkOrder(false)
    }
  }

  const handleUnarchive = async () => {
    const result = await unarchiveVehicle(vehicle.id)
    if (result.success) {
      toast.success(t('vehicleUnarchived'))
      router.refresh()
    } else {
      modal.open('error', tErr('error'), result.error || t('unarchiveError'))
    }
  }

  const handleAiSummary = async () => {
    setAiSummaryLoading(true)
    try {
      const result = await aiSummarizeVehicleHistory(vehicle.id, aiSurface.included)
      if (result.success && result.data) {
        toast.success(t('aiSummaryGenerated'))
        router.refresh()
      } else if (!handleGated(result)) {
        toast.error(result.error ?? t('aiSummaryError'))
      }
    } catch {
      toast.error(t('aiSummaryError'))
    } finally {
      setAiSummaryLoading(false)
    }
  }

  const handleCommonIssues = async () => {
    setCommonIssuesLoading(true)
    try {
      const result = await aiGetCommonIssues(vehicle.id, aiSurface.included)
      if (result.success && result.data) {
        router.refresh()
      } else if (!handleGated(result)) {
        toast.error(result.error ?? t('aiSummaryError'))
      }
    } catch {
      toast.error(t('aiSummaryError'))
    } finally {
      setCommonIssuesLoading(false)
    }
  }

  const handleClearAiMessage = async (type: string) => {
    try {
      const result = await aiClearMessage(vehicle.id, type)
      if (result.success) {
        if (type === AI_MESSAGE_TYPES.SUMMARY) setActiveAiPanel(null)
        router.refresh()
      }
    } catch {
      toast.error(t('aiSummaryError'))
    }
  }

  const handleDelete = async () => {
    const name = `${vehicleNameOf(vehicle)}`
    const ok = await confirm({
      title: t('deleteTitle'),
      description: t('deleteDescription', { name }),
      subject: [{ label: name, detail: vehicle.licensePlate ?? undefined, icon: VehicleIcon }],
      confirmLabel: tc('delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    const result = await deleteVehicle(vehicle.id)
    if (result.success) {
      toast.success(t('vehicleDeleted'))
      router.push(backHref)
    } else {
      modal.open('error', tErr('error'), result.error || t('vehicleDeleteError'))
    }
  }

  return (
    <div className="flex flex-col gap-4 xl:h-[calc(100svh-5rem)]">
      {/* Archived banner */}
      {vehicle.isArchived && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            <Archive className="h-4 w-4 text-amber-600" />
            <span className="font-medium text-amber-600">{t('vehicleArchived')}</span>
            {vehicle.archiveReason && (
              <span className="text-muted-foreground">&mdash; {vehicle.archiveReason}</span>
            )}
          </div>
          <Button size="sm" variant="outline" onClick={handleUnarchive}>
            <ArchiveRestore className="mr-1 h-3.5 w-3.5" />
            {t('unarchive')}
          </Button>
        </div>
      )}

      {rawBack && (
        <Link
          href={backHref}
          className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {tc('back')}
        </Link>
      )}

      <div className="grid items-start gap-5 xl:min-h-0 xl:flex-1 xl:grid-cols-[21.5rem_minmax(0,1fr)] xl:grid-rows-[minmax(0,1fr)] xl:items-stretch">
        {/* The vehicle: who it is, what it is, what is open on it. */}
        {/* On a wide screen this is one card beside the jobs. Narrower, where
            everything is one column, it comes apart into two cards with the
            jobs between them: the car and its overview first, then the jobs,
            then the owner, details, follow-up and notes. Nobody on a phone
            scrolls past the notes to reach the work. */}
        <aside
          className="contents xl:flex xl:max-h-full xl:min-w-0 xl:flex-col xl:self-start xl:overflow-hidden xl:rounded-xl xl:border xl:bg-card"
          aria-label={vehicleName}
        >
          {/* The card keeps its corners and the list scrolls inside it: the
              scrollbar stops short of the rounded corners and sits a little
              in from the border, and its space is always kept, so nothing in
              the panel moves sideways when it appears. */}
          <div className="contents xl:my-2 xl:mr-1 xl:block xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:overflow-x-hidden xl:overscroll-contain xl:py-1 xl:pl-3 xl:pr-0.5 xl:[scrollbar-gutter:stable]">
            <div className="order-1 min-w-0 rounded-xl border bg-card p-3 xl:rounded-none xl:border-0 xl:bg-transparent xl:p-0 xl:order-none">
              {/* A small photo beside the name: enough to know the car, without
              pushing who owns it and what is open on it down the panel. */}
              <div className="flex items-start gap-3 px-1.5 pt-1.5">
                {vehicle.imageUrl ? (
                  <button
                    type="button"
                    onClick={() => setShowImage(true)}
                    aria-label={vehicleName}
                    className="block h-[4.5rem] w-24 shrink-0 cursor-zoom-in overflow-hidden rounded-lg bg-muted"
                  >
                    <img
                      src={vehicle.imageUrl}
                      alt={vehicleName}
                      className="h-full w-full object-cover"
                    />
                  </button>
                ) : vehicle.isArchived ? (
                  <div className="flex h-[4.5rem] w-24 shrink-0 items-center justify-center rounded-lg bg-muted">
                    <VehicleIcon className="h-8 w-8 text-muted-foreground/50" strokeWidth={1.25} />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowEditForm(true)}
                    aria-label={t('addPhoto')}
                    title={t('addPhoto')}
                    className="flex h-[4.5rem] w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-muted/50 text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                  >
                    <Camera className="h-4 w-4" />
                    <span className="text-[11px] font-medium">{t('addPhoto')}</span>
                  </button>
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  {vehicle.licensePlate && (
                    <PlateChip
                      plate={vehicle.licensePlate}
                      size="md"
                      copyLabel={tForm('licensePlate')}
                    />
                  )}
                  <h1 className="font-display text-lg font-semibold leading-tight tracking-tight">
                    {vehicleName}
                  </h1>
                </div>
              </div>

              {(vehicle.soldReportedAt || vehicle.inspectionStatus?.registered === false) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1.5 pt-3">
                  {vehicle.soldReportedAt && (
                    <StatusLamp tone="amber" className="text-xs">
                      {t('soldReported', { date: formatDate(vehicle.soldReportedAt) })}
                    </StatusLamp>
                  )}
                  {vehicle.inspectionStatus?.registered === false && (
                    <StatusLamp tone="red" className="text-xs">
                      {t('notRegistered')}
                    </StatusLamp>
                  )}
                </div>
              )}

              <div className="flex items-center gap-1.5 px-1.5 pt-3">
                {!vehicle.isArchived && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8"
                    onClick={() => setShowEditForm(true)}
                    aria-label={t('editVehicle')}
                    title={t('editVehicle')}
                  >
                    <Pencil className="mr-1 h-3.5 w-3.5" />
                    {t('edit')}
                  </Button>
                )}
                {aiEnabled && (
                  <AskAiSheet
                    subject={{ type: 'vehicle', id: vehicle.id }}
                    title={vehicleName}
                    className="h-8"
                  />
                )}
                {/* Right after somebody tries this page, a one-time pointer at
                the menu that takes them back to the classic one. */}
                <FeatureHint
                  id="vehicle-page.back-to-classic.v1"
                  eligible
                  open={backHint.show}
                  onDismiss={backHint.dismiss}
                  side="right"
                  title={tLayout('backHintTitle')}
                  body={tLayout('backHintBody')}
                >
                  {(hinting) => (
                    <span
                      className={cn(
                        'ml-auto rounded-md transition-shadow',
                        hinting && 'ring-2 ring-primary ring-offset-2 ring-offset-card'
                      )}
                    >
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="sm" className="h-8 px-2">
                            <MoreVertical className="mr-1 h-4 w-4" />
                            {tA11y('more')}
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {aiEnabled && vehicle._count.serviceRecords > 0 && (
                            <DropdownMenuItem onClick={() => setActiveAiPanel('summary')}>
                              <Sparkles className="mr-2 h-4 w-4" />
                              {t('aiSummary')}
                            </DropdownMenuItem>
                          )}
                          {aiEnabled && (
                            <DropdownMenuItem onClick={() => setActiveAiPanel('issues')}>
                              <AlertTriangle className="mr-2 h-4 w-4" />
                              {t('commonIssues')}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            onClick={handleExportPdf}
                            disabled={isExporting || vehicle._count.serviceRecords === 0}
                          >
                            <Download className="mr-2 h-4 w-4" />
                            {tServices('exportServiceHistory')}
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => switchLayout('classic', 'menu')}>
                            <LayoutList className="mr-2 h-4 w-4" />
                            {tLayout('useClassicMenu')}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {vehicle.isArchived ? (
                            <DropdownMenuItem onClick={handleUnarchive}>
                              <ArchiveRestore className="mr-2 h-4 w-4" />
                              {t('unarchive')}
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem onClick={() => setShowArchiveDialog(true)}>
                              <Archive className="mr-2 h-4 w-4" />
                              {t('archive')}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-destructive" onClick={handleDelete}>
                            <Trash2 className="mr-2 h-4 w-4" />
                            {t('delete')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </span>
                  )}
                </FeatureHint>
              </div>

              <div className="mx-1.5 my-3 h-px bg-border" />

              {/* What a caller asks first, in one place and always in the same order. */}
              <h2 className="px-1.5 pb-1.5 text-[13px] font-semibold">{t('glance')}</h2>
              <dl className="grid grid-cols-[7.75rem_minmax(0,1fr)] gap-x-4 gap-y-2 px-1.5 text-[13px]">
                <dt className="text-muted-foreground">
                  {isMarine ? tServices('table.mileageMarine') : tServices('table.mileage')}
                </dt>
                <dd className="min-w-0">
                  <span className="tabular-nums">
                    {formatNumber(vehicle.mileage)} {distUnit}
                  </span>
                  {predictionData && (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="mt-0.5 block w-fit cursor-help text-xs text-muted-foreground underline decoration-dotted decoration-muted-foreground/50 underline-offset-2">
                            {t('predictedToday', {
                              value: formatNumber(predictionData.predictedMileage),
                              unit: distUnit,
                            })}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p className="max-w-xs text-xs">
                            {t('predictedTooltip')} ({predictionData.confidencePercent}%)
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  )}
                  {predictionData?.status && predictionData.maintenanceDismissed ? (
                    <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <EyeOff className="h-3 w-3" />
                      {t('dismissed')}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-5 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                        disabled={isDismissPending}
                        onClick={handleUndismissMaintenance}
                      >
                        {isDismissPending ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <>
                            <Undo2 className="mr-0.5 h-3 w-3" />
                            {t('undo')}
                          </>
                        )}
                      </Button>
                    </span>
                  ) : (
                    (predictionData?.status === 'overdue' ||
                      predictionData?.status === 'approaching') && (
                      <span className="mt-1 flex items-center gap-1">
                        <StatusLamp
                          tone={predictionData.status === 'overdue' ? 'red' : 'amber'}
                          className="text-xs"
                        >
                          {predictionData.status === 'overdue'
                            ? t('serviceOverdue')
                            : t('serviceSoon')}
                        </StatusLamp>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5 text-muted-foreground hover:text-foreground"
                          disabled={isDismissPending}
                          onClick={handleDismissMaintenance}
                          aria-label={t('dismissMaintenance')}
                        >
                          {isDismissPending ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <X className="h-3 w-3" />
                          )}
                        </Button>
                      </span>
                    )
                  )}
                </dd>

                {glance && (
                  <>
                    <dt className="text-muted-foreground">{t('lastVisit')}</dt>
                    <dd className="min-w-0">
                      {glance.lastVisit ? (
                        <>
                          {glance.lastVisitJobId ? (
                            <Link
                              href={`/vehicles/${vehicle.id}/service/${glance.lastVisitJobId}`}
                              className={cn('tabular-nums', RAIL_LINK)}
                            >
                              {formatDate(new Date(glance.lastVisit))}
                            </Link>
                          ) : (
                            <span className="tabular-nums">
                              {formatDate(new Date(glance.lastVisit))}
                            </span>
                          )}
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {numberFormat.relativeTime(
                              new Date(glance.lastVisit),
                              new Date(glance.now)
                            )}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">–</span>
                      )}
                    </dd>

                    <dt className="text-muted-foreground">{t('nextBooking')}</dt>
                    <dd className="min-w-0 tabular-nums">
                      {nextAppointment ? (
                        <Link href={appointmentHref(nextAppointment.id)} className={RAIL_LINK}>
                          {formatDateTime(new Date(nextAppointment.startAt))}
                        </Link>
                      ) : glance.nextBooking && glance.nextBookingJobId ? (
                        <Link
                          href={`/vehicles/${vehicle.id}/service/${glance.nextBookingJobId}`}
                          className={RAIL_LINK}
                        >
                          {formatDateTime(new Date(glance.nextBooking))}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">–</span>
                      )}
                    </dd>
                  </>
                )}

                {vehicle.inspectionStatus?.dueAt && (
                  <>
                    <dt className="text-muted-foreground">{t('inspectionDueLabel')}</dt>
                    <dd
                      className="min-w-0"
                      title={
                        vehicle.inspectionStatus.checkedAt
                          ? t('inspectionCheckedAt', {
                              date: formatDate(vehicle.inspectionStatus.checkedAt),
                            })
                          : undefined
                      }
                    >
                      <StatusLamp
                        tone={
                          INSPECTION_LAMP[inspectionTone(vehicle.inspectionStatus.dueAt, timezone)]
                        }
                        className="text-[13px] font-normal text-foreground"
                      >
                        <span className="tabular-nums">
                          {formatDate(vehicle.inspectionStatus.dueAt)}
                        </span>
                      </StatusLamp>
                    </dd>
                  </>
                )}

                {glance && (
                  <>
                    <dt className="text-muted-foreground">{tHeader('unpaid')}</dt>
                    <dd
                      className={cn(
                        'min-w-0 tabular-nums',
                        glance.unpaid > 0
                          ? 'font-semibold text-destructive'
                          : 'text-muted-foreground'
                      )}
                    >
                      {owedJobIds.length === 1 ? (
                        <Link
                          href={`/vehicles/${vehicle.id}/service/${owedJobIds[0]}`}
                          className={cn(
                            RAIL_LINK,
                            'decoration-destructive/40 hover:decoration-destructive'
                          )}
                        >
                          {formatCurrency(glance.unpaid, currencyCode)}
                        </Link>
                      ) : (
                        formatCurrency(glance.unpaid, currencyCode)
                      )}
                    </dd>
                  </>
                )}

                <dt className="text-muted-foreground">{t('spent')}</dt>
                <dd className="min-w-0">
                  <span className="tabular-nums">
                    {formatCurrency(lifetimeSpend, currencyCode)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleTabChange('services')}
                    className={cn(
                      'ml-1.5 text-xs text-muted-foreground hover:text-foreground',
                      RAIL_LINK
                    )}
                  >
                    {t('spentOver', { count: vehicle._count.serviceRecords })}
                  </button>
                </dd>
              </dl>
            </div>

            <div className="order-3 min-w-0 rounded-xl border bg-card p-3 xl:rounded-none xl:border-0 xl:bg-transparent xl:p-0 xl:order-none">
              <div className="mx-1.5 my-3 hidden h-px bg-border xl:block" />

              <h2 className="px-1.5 pb-1.5 text-[13px] font-semibold">{t('owner')}</h2>
              <dl className="grid grid-cols-[7.75rem_minmax(0,1fr)] gap-x-4 gap-y-2 px-1.5 text-[13px]">
                <dd className="col-span-2 min-w-0">
                  {vehicle.customer ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-semibold text-muted-foreground">
                        {initials(vehicle.customer.name)}
                      </span>
                      <Link
                        href={`/customers/${vehicle.customer.id}`}
                        className={cn('truncate font-medium', RAIL_LINK)}
                      >
                        {vehicle.customer.name}
                      </Link>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{tPlate('noOwner')}</span>
                  )}
                  {vehicle.customer?.company && (
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {vehicle.customer.company}
                    </span>
                  )}
                </dd>

                {vehicle.customer?.phone && (
                  <>
                    <dt className="text-muted-foreground">{t('phone')}</dt>
                    <dd className="flex min-w-0 items-center gap-1">
                      <a
                        href={`tel:${vehicle.customer.phone}`}
                        className="truncate tabular-nums hover:underline"
                      >
                        {vehicle.customer.phone}
                      </a>
                      <CopyValue
                        value={vehicle.customer.phone}
                        label={t('phone')}
                        className="-my-1"
                      />
                    </dd>
                  </>
                )}

                {vehicle.customer?.email && (
                  <>
                    <dt className="text-muted-foreground">{t('email')}</dt>
                    <dd className="flex min-w-0 items-center gap-1">
                      <a
                        href={`mailto:${vehicle.customer.email}`}
                        title={vehicle.customer.email}
                        className="truncate hover:underline"
                      >
                        {vehicle.customer.email}
                      </a>
                      <CopyValue
                        value={vehicle.customer.email}
                        label={t('email')}
                        className="-my-1"
                      />
                    </dd>
                  </>
                )}

                {glance && glance.otherVehicles > 0 && vehicle.customer && (
                  <dd className="col-span-2">
                    <Link
                      href={`/customers/${vehicle.customer.id}`}
                      className={cn(
                        'text-xs text-muted-foreground hover:text-foreground',
                        RAIL_LINK
                      )}
                    >
                      {t(isMarine ? 'otherVehiclesMarine' : 'otherVehicles', {
                        count: glance.otherVehicles,
                      })}
                    </Link>
                  </dd>
                )}
              </dl>

              {(vehicle.vin ||
                specs.length > 0 ||
                customRows.length > 0 ||
                vehicle.purchaseDate ||
                tireSets.length > 0) && (
                <>
                  <div className="mx-1.5 my-3 h-px bg-border" />
                  <h2 className="px-1.5 pb-1.5 text-[13px] font-semibold">{t('vehicleFacts')}</h2>
                  <dl className="grid grid-cols-[7.75rem_minmax(0,1fr)] gap-x-4 gap-y-2 px-1.5 text-[13px]">
                    {vehicle.vin && (
                      <DetailRow
                        label={tPlate('vin')}
                        onEdit={canEditDetails ? () => editDetail('vin') : undefined}
                        editTitle={t('editVehicle')}
                        after={
                          <CopyValue value={vehicle.vin} label={tPlate('vin')} className="-my-1" />
                        }
                      >
                        <span className="min-w-0 break-all font-mono text-[11.5px] leading-5">
                          {vehicle.vin}
                        </span>
                      </DetailRow>
                    )}

                    {specs.map(([label, value, mono, field]) => (
                      <DetailRow
                        key={label}
                        label={label}
                        onEdit={canEditDetails ? () => editDetail(field) : undefined}
                        editTitle={t('editVehicle')}
                        after={
                          mono && value ? (
                            <CopyValue value={value} label={label} className="-my-1" />
                          ) : null
                        }
                      >
                        {value ? (
                          <span
                            className={cn(
                              'min-w-0 break-words',
                              mono && 'font-mono text-xs leading-5'
                            )}
                          >
                            {value}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-primary">
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            {tc('add')}
                          </span>
                        )}
                      </DetailRow>
                    ))}

                    {customRows.map((row) => (
                      <DetailRow
                        key={row.id}
                        label={row.label}
                        onEdit={
                          canEditDetails
                            ? () => editDetail(`custom-field-input-${row.id}`)
                            : undefined
                        }
                        editTitle={t('editVehicle')}
                      >
                        <span className="min-w-0 whitespace-pre-wrap break-words">{row.text}</span>
                      </DetailRow>
                    ))}

                    {tireSets.some((set) => set.status === 'stored') && (
                      <>
                        <dt className="text-muted-foreground">{t('tyres')}</dt>
                        <dd className="min-w-0 text-[13px]">
                          <VehicleTireSets sets={tireSets} />
                        </dd>
                      </>
                    )}

                    {vehicle.purchaseDate && (
                      <>
                        <dt className="text-muted-foreground">{t('purchasedOn')}</dt>
                        <dd>{formatDate(new Date(vehicle.purchaseDate))}</dd>
                      </>
                    )}
                  </dl>
                </>
              )}

              {/* The meters besides the odometer: engine hours and the like. */}
              {meterTypes.length > 0 && (
                <>
                  <div className="mx-1.5 my-3 h-px bg-border" />
                  <VehicleMeters
                    className="px-1.5"
                    vehicleId={vehicle.id}
                    types={meterTypes}
                    meters={vehicleMeters}
                  />
                </>
              )}

              {/* The equipment fitted to it: crane, tail lift and the like. */}
              {equipment && (
                <>
                  <div className="mx-1.5 my-3 h-px bg-border" />
                  <VehicleEquipment
                    className="px-1.5"
                    vehicleId={vehicle.id}
                    equipment={equipment}
                    today={today}
                  />
                </>
              )}

              {/* "Is this car booked?" answered without the calendar. */}
              {appointments.length > 0 && (
                <>
                  <div className="mx-1.5 my-3 h-px bg-border" />
                  <VehicleAppointments appointments={appointments} />
                </>
              )}

              <div className="mx-1.5 my-3 h-px bg-border" />

              {/* What is still to do: observations nobody has dealt with, reminders not yet due. */}
              <div className="flex items-center justify-between px-1.5 pb-1">
                <h2 className="text-[13px] font-semibold">{t('openItems')}</h2>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="-mr-1.5 h-7 gap-1 px-2 text-xs text-muted-foreground"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t('addOpenItem')}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onClick={() => {
                        setEditingFinding(undefined)
                        setShowFindingForm(true)
                      }}
                    >
                      <AlertTriangle className="mr-2 h-4 w-4" />
                      {tf('addFinding')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        setEditingReminder(undefined)
                        setShowReminderForm(true)
                      }}
                    >
                      <Bell className="mr-2 h-4 w-4" />
                      {tr('addReminder')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {openFindings.length === 0 &&
              activeReminders.length === 0 &&
              waitingQuotes.length === 0 &&
              openInspections.length === 0 ? (
                <p className="px-1.5 pb-1 text-[13px] text-muted-foreground">{t('nothingOpen')}</p>
              ) : (
                <ul className="space-y-0.5">
                  {/* What is waiting on somebody: a quote not answered, a check not finished. */}
                  {waitingQuotes.map((q) => (
                    <li key={q.id}>
                      <Link
                        href={`/quotes/${q.id}`}
                        className="flex w-full items-start gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-muted/50"
                      >
                        <FileText
                          aria-hidden
                          className="mt-[3px] h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium leading-snug">
                            {q.title}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {[
                              t('feed.quote'),
                              q.quoteNumber,
                              quoteStatusLabel(q.status, tQuoteStatus),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                        {q.totalAmount > 0 && (
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                            {formatCurrency(q.totalAmount, currencyCode)}
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                  {openInspections.map((insp) => (
                    <li key={insp.id}>
                      <Link
                        href={`/inspections/${insp.id}`}
                        className="flex w-full items-start gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-muted/50"
                      >
                        <ClipboardCheck
                          aria-hidden
                          className="mt-[3px] h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-medium leading-snug">
                            {insp.template.name}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {t('tabs.inspections')} · {t('feed.inspectionOpen')}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                  {openFindings.slice(0, 4).map((f) => (
                    <li key={f.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFinding(f)
                          setShowFindingForm(true)
                        }}
                        className="flex w-full items-start gap-2.5 rounded-lg px-1.5 py-2 text-left transition-colors hover:bg-muted/50"
                      >
                        <StatusLamp tone={findingTone(f.severity)} className="mt-[5px]" />
                        <span className="min-w-0">
                          <span className="block text-[13px] font-medium leading-snug">
                            {f.description}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {t('observationItem', {
                              severity: tf(
                                `severity.${f.severity}` as
                                  | 'severity.urgent'
                                  | 'severity.needs_work'
                                  | 'severity.monitor'
                              ).toLowerCase(),
                            })}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                  {activeReminders.slice(0, 3).map((r) => {
                    const urgency = getUrgency(r)
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingReminder(r)
                            setShowReminderForm(true)
                          }}
                          className="flex w-full items-start gap-2.5 rounded-lg px-1.5 py-2 text-left transition-colors hover:bg-muted/50"
                        >
                          <StatusLamp
                            tone={
                              urgency === 'overdue'
                                ? 'red'
                                : urgency === 'due-soon'
                                  ? 'amber'
                                  : 'slate'
                            }
                            className="mt-[5px]"
                          />
                          <span className="min-w-0">
                            <span className="block text-[13px] font-medium leading-snug">
                              {r.title}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {t('reminderItem', {
                                due: r.dueDate
                                  ? tr('due', {
                                      date: r.hasDueTime
                                        ? formatDateTime(new Date(r.dueDate))
                                        : formatDate(new Date(r.dueDate)),
                                    })
                                  : r.dueMileage
                                    ? tr('dueAt', {
                                        mileage: formatNumber(r.dueMileage),
                                        unit: distUnit,
                                      })
                                    : '',
                              })}
                            </span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
              <div className="mt-1 flex items-center gap-4 border-t px-1.5 pt-2.5">
                <button
                  type="button"
                  onClick={() => handleTabChange('findings')}
                  className={cn(
                    'inline-flex items-center gap-1.5 text-xs font-medium transition-colors hover:text-foreground',
                    activeTab === 'findings' ? 'text-foreground' : 'text-muted-foreground'
                  )}
                >
                  {tf('sectionTitle')}
                  <span className="tabular-nums opacity-70">{vehicle._count.findings}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleTabChange('reminders')}
                  className={cn(
                    'inline-flex items-center gap-1.5 text-xs font-medium transition-colors hover:text-foreground',
                    activeTab === 'reminders' ? 'text-foreground' : 'text-muted-foreground'
                  )}
                >
                  {t('tabs.reminders')}
                  <span
                    className={cn(
                      'tabular-nums',
                      overdueCount > 0 ? 'font-semibold text-destructive' : 'opacity-70'
                    )}
                  >
                    {overdueCount || vehicle._count.reminders}
                  </span>
                </button>
              </div>

              <div className="mx-1.5 my-3 h-px bg-border" />

              {/* Every note about the car, the pinned ones first. A short one is
              a fact and reads as one; a longer one shows how it starts. */}
              <div className="flex items-center justify-between px-1.5 pb-1">
                <h2 className="text-[13px] font-semibold">
                  {t('tabs.notes')}
                  {railNotes.length > 0 && (
                    <span className="ml-1.5 text-xs font-normal tabular-nums text-muted-foreground">
                      {vehicle._count.notes}
                    </span>
                  )}
                </h2>
                <Button
                  variant="ghost"
                  size="sm"
                  className="-mr-1.5 h-7 gap-1 px-2 text-xs text-muted-foreground"
                  onClick={() => {
                    setEditingNote(undefined)
                    setShowNoteForm(true)
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('addOpenItem')}
                </Button>
              </div>
              {railNotes.length === 0 ? (
                <p className="px-1.5 pb-1 text-[13px] text-muted-foreground">{tNotes('empty')}</p>
              ) : (
                <ul className="space-y-0.5">
                  {railNotes.slice(0, NOTES_IN_RAIL).map((note) => {
                    const text = plainText(note.content)
                    const fact = text.length > 0 && text.length <= 28 && !note.isPinned
                    return (
                      <li key={note.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedNote(note)}
                          className={cn(
                            'w-full rounded-lg px-1.5 py-1.5 text-left text-[13px] transition-colors hover:bg-muted/50',
                            !fact && 'flex gap-2.5',
                            fact
                              ? 'grid grid-cols-[7.75rem_minmax(0,1fr)] items-baseline gap-x-4'
                              : 'items-start'
                          )}
                        >
                          {fact ? (
                            <>
                              <span className="min-w-0 truncate text-muted-foreground">
                                {note.title}
                              </span>
                              <span className="min-w-0 break-words">{text}</span>
                            </>
                          ) : (
                            <>
                              {note.isPinned && (
                                <Pin
                                  aria-hidden
                                  className="mt-[3px] h-3.5 w-3.5 shrink-0 text-primary"
                                />
                              )}
                              <span className="min-w-0">
                                <span className="block font-medium leading-snug">{note.title}</span>
                                {text && (
                                  <span className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                                    {text}
                                  </span>
                                )}
                              </span>
                            </>
                          )}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
              {railNotes.length > NOTES_IN_RAIL && (
                <button
                  type="button"
                  onClick={() => handleTabChange('notes')}
                  className="mt-1 px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {t('viewAll')}
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* The vehicle's history, and the lists that hang off it. */}
        <section className="order-2 flex min-w-0 flex-col gap-4 xl:order-none xl:min-h-0">
          {/* Narrower than the two-column layout the chips get a line of
              their own, so the search field cannot squeeze them down to one. */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="scrollbar-none -mx-1 flex w-[calc(100%+0.5rem)] min-w-0 shrink-0 items-center gap-1.5 overflow-x-auto px-1 py-0.5 xl:w-auto xl:flex-1 xl:shrink">
              {views.map((view) => (
                <button
                  key={view.id}
                  type="button"
                  aria-pressed={activeTab === view.id}
                  onClick={() => handleTabChange(view.id)}
                  className={cn(
                    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors',
                    activeTab === view.id
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'bg-card text-foreground/80 hover:border-foreground/25 hover:text-foreground'
                  )}
                >
                  {view.label}
                  {view.count > 0 && (
                    <span
                      className={cn(
                        'text-xs tabular-nums',
                        view.alert
                          ? 'font-semibold text-destructive'
                          : activeTab === view.id
                            ? 'text-primary-foreground/70'
                            : 'text-muted-foreground'
                      )}
                    >
                      {view.count}
                    </span>
                  )}
                </button>
              ))}
              {listView && (
                <button
                  type="button"
                  aria-pressed
                  onClick={() => handleTabChange('all')}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-primary bg-primary pl-3 pr-2 text-[13px] font-medium text-primary-foreground"
                >
                  {listView.label}
                  <span className="text-xs tabular-nums text-primary-foreground/70">
                    {listView.count}
                  </span>
                  <X className="h-3.5 w-3.5 opacity-70" aria-label={tc('back')} />
                </button>
              )}
            </div>
            {isFeedView && (
              <form
                onSubmit={commitSearch}
                className="relative min-w-40 flex-1 max-sm:basis-full xl:w-56 xl:flex-none"
              >
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setSearchInput('')
                  }}
                  placeholder={t('feed.search')}
                  aria-label={t('feed.search')}
                  className="h-10 pl-8 pr-8 text-base sm:h-8 md:text-[13px]"
                />
                {showSearching ? (
                  <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
                ) : (
                  searchInput && (
                    <button
                      type="button"
                      onClick={() => setSearchInput('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                      aria-label={tc('cancel')}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )
                )}
              </form>
            )}
            {/* One place to add from, and it always adds what the list in
                front of you holds: a work order over the history, a quote
                over the quotes, a note over the notes. Everything else that
                can be added waits behind the arrow, in the same order on
                every tab. */}
            {!vehicle.isArchived && (
              <ButtonGroup className="shrink-0 max-sm:w-full">
                {primaryAdder.href ? (
                  <Button size="sm" className="h-10 max-sm:flex-1 sm:h-8" asChild>
                    <Link href={primaryAdder.href}>
                      <Plus className="mr-1 h-4 w-4" />
                      {primaryAdder.label}
                    </Link>
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    className="h-10 max-sm:flex-1 sm:h-8"
                    onClick={primaryAdder.run}
                  >
                    <Plus className="mr-1 h-4 w-4" />
                    {primaryAdder.label}
                  </Button>
                )}
                <ButtonGroupSeparator className="bg-primary-foreground/25" />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="sm"
                      className="h-10 w-12 px-0 sm:h-8 sm:w-8"
                      aria-label={t('moreToAdd')}
                      title={t('moreToAdd')}
                    >
                      <ChevronDown className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-48">
                    {otherAdders.map((adder, i) => {
                      const Icon = adder.icon
                      return (
                        <Fragment key={adder.id}>
                          {/* Documents first, then the things kept about the car. */}
                          {i > 0 && adder.group !== otherAdders[i - 1].group && (
                            <DropdownMenuSeparator />
                          )}
                          {adder.href ? (
                            <DropdownMenuItem asChild>
                              <Link href={adder.href}>
                                <Icon className="mr-2 h-4 w-4" />
                                {adder.label}
                              </Link>
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem onClick={adder.run}>
                              <Icon className="mr-2 h-4 w-4" />
                              {adder.label}
                            </DropdownMenuItem>
                          )}
                        </Fragment>
                      )
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
            )}
          </div>

          {/* On a wide screen only this part scrolls: the vehicle and the chips stay put. */}
          <div
            ref={historyScroll}
            className="space-y-4 xl:-mr-3 xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:overscroll-contain xl:pr-3"
          >
            {/* AI Summary Panel */}
            {activeAiPanel === 'summary' && aiEnabled && (
              <Card className="py-0 gap-0 overflow-hidden">
                <div className="flex items-center justify-between border-b bg-muted/30 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-purple-500" />
                    <h3 className="text-sm font-semibold">{t('aiSummaryTitle')}</h3>
                    {storedSummary && (
                      <span className="text-[11px] text-muted-foreground">
                        {t('aiSummaryUpdated', {
                          date: formatDate(new Date(storedSummary.updatedAt)),
                        })}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1.5 text-xs"
                      onClick={handleAiSummary}
                      disabled={aiSummaryLoading || !aiSurface.ready}
                    >
                      {aiSummaryLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {storedSummary ? t('aiSummaryRegenerate') : t('aiSummaryGenerate')}
                    </Button>
                    {storedSummary && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                        onClick={() => handleClearAiMessage(AI_MESSAGE_TYPES.SUMMARY)}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0 text-muted-foreground"
                      aria-label={t('closePanel')}
                      title={t('closePanel')}
                      onClick={() => setActiveAiPanel(null)}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                <IncludedAiNotice use="historySummary" className="px-4 pt-3" />
                <div className="px-4 py-3">
                  {aiSummaryLoading && !storedSummary ? (
                    <div className="flex items-center justify-center py-6">
                      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : storedSummary ? (
                    (() => {
                      let summary: {
                        overview: string
                        majorWork: { title: string; date: string | null; cost: number }[]
                        recurringIssues: { title: string; description: string }[]
                        upcomingMaintenance: { item: string; urgency: string; reason: string }[]
                      } | null = null
                      try {
                        const raw = storedSummary.content
                          .replace(/^```json?\n?|\n?```$/g, '')
                          .trim()
                        summary = JSON.parse(raw)
                      } catch {
                        return (
                          <div className="text-sm text-muted-foreground whitespace-pre-wrap">
                            {storedSummary.content}
                          </div>
                        )
                      }
                      if (!summary) return null
                      const urgencyColor: Record<string, string> = {
                        high: 'bg-red-500/10 text-red-600 border-red-500/20',
                        medium: 'bg-amber-500/10 text-amber-600 border-amber-500/20',
                        low: 'bg-green-500/10 text-green-600 border-green-500/20',
                      }
                      return (
                        <div className="space-y-4">
                          <p className="text-sm">{summary.overview}</p>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {summary.majorWork.length > 0 && (
                              <div>
                                <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-2 flex items-center gap-1.5">
                                  <Wrench className="h-3.5 w-3.5" />
                                  {t('summaryMajorWork')}
                                </h4>
                                <div className="space-y-1.5">
                                  {summary.majorWork.map((w, i) => (
                                    <div key={i} className="text-sm">
                                      <span className="font-medium">{w.title}</span>
                                      {(w.date || w.cost > 0) && (
                                        <span className="text-xs text-muted-foreground ml-2">
                                          {[
                                            w.date,
                                            w.cost > 0 &&
                                              new Intl.NumberFormat('en-US', {
                                                minimumFractionDigits: 0,
                                              }).format(w.cost),
                                          ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                        </span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {summary.upcomingMaintenance.length > 0 && (
                              <div>
                                <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-2 flex items-center gap-1.5">
                                  <Clock className="h-3.5 w-3.5" />
                                  {t('summaryUpcoming')}
                                </h4>
                                <div className="space-y-2">
                                  {summary.upcomingMaintenance.map((m, i) => (
                                    <div key={i}>
                                      <div className="flex items-center gap-2">
                                        <span className="text-sm font-medium">{m.item}</span>
                                        <Badge
                                          variant="outline"
                                          className={`text-[10px] px-1.5 py-0 ${urgencyColor[m.urgency] || urgencyColor.medium}`}
                                        >
                                          {m.urgency}
                                        </Badge>
                                      </div>
                                      <p className="text-xs text-muted-foreground mt-0.5">
                                        {m.reason}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {summary.recurringIssues.length > 0 && (
                              <div className="md:col-span-2">
                                <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-2 flex items-center gap-1.5">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  {t('summaryRecurringIssues')}
                                </h4>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                                  {summary.recurringIssues.map((issue, i) => (
                                    <div key={i} className="text-sm">
                                      <span className="font-medium">{issue.title}</span>
                                      <p className="text-xs text-muted-foreground mt-0.5">
                                        {issue.description}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })()
                  ) : (
                    <p className="text-sm text-muted-foreground italic">{t('aiSummaryEmpty')}</p>
                  )}
                </div>
              </Card>
            )}

            {/* Recalls, owner complaints and crash rating for this model year. */}
            {safetyAvailable && !isMarine && (
              <VehicleSafetyPanel
                vehicleId={vehicle.id}
                make={vehicle.make}
                model={vehicle.model}
                year={vehicle.year}
                existingFindings={findingBatch.rows.map((f) => f.description)}
              />
            )}

            {activeAiPanel === 'issues' && aiEnabled && (
              <Card className="gap-0 overflow-hidden py-0">
                <div className="flex items-center gap-2 border-b px-4 py-2.5">
                  <AlertTriangle className="h-4 w-4 text-amber-500" />
                  <h3 className="text-sm font-semibold">
                    {t('commonIssuesTitle', { make: vehicle.make, model: vehicle.model })}
                  </h3>
                  {storedCommonIssues && (
                    <span className="text-[11px] text-muted-foreground">
                      {t('aiSummaryUpdated', {
                        date: formatDate(new Date(storedCommonIssues.updatedAt)),
                      })}
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1.5 text-xs"
                      onClick={handleCommonIssues}
                      disabled={commonIssuesLoading || !aiSurface.ready}
                    >
                      {commonIssuesLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {storedCommonIssues ? t('aiSummaryRegenerate') : t('aiSummaryGenerate')}
                    </Button>
                    {storedCommonIssues && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        aria-label={tc('delete')}
                        title={tc('delete')}
                        onClick={() => handleClearAiMessage(AI_MESSAGE_TYPES.COMMON_ISSUES)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground"
                      aria-label={t('closePanel')}
                      title={t('closePanel')}
                      onClick={() => setActiveAiPanel(null)}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                <IncludedAiNotice use="commonIssues" className="px-4 pt-3" />
                {commonIssuesLoading && !storedCommonIssues ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                  </div>
                ) : commonIssues === null ? (
                  <p className="px-4 py-4 text-sm text-muted-foreground">
                    {t('commonIssuesEmpty')}
                  </p>
                ) : typeof commonIssues === 'string' ? (
                  <p className="whitespace-pre-wrap px-4 py-4 text-sm text-muted-foreground">
                    {commonIssues}
                  </p>
                ) : (
                  <ul className="grid divide-y md:grid-cols-2 md:divide-y-0">
                    {commonIssues.map((issue, i) => {
                      const sev = Math.max(1, Math.min(5, issue.severity ?? 3))
                      return (
                        <li key={i} className="flex items-start gap-3 px-4 py-3">
                          <span title={severityLabel(sev)} className="mt-[7px]">
                            <StatusLamp tone={sev >= 4 ? 'red' : sev >= 3 ? 'amber' : 'slate'} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium leading-snug">{issue.title}</p>
                            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                              {issue.description}
                            </p>
                            {(issue.risk || issue.cost) && (
                              <p className="mt-1 text-[11px] font-medium text-foreground/70">
                                {[issue.risk, issue.cost].filter(Boolean).join(' · ')}
                              </p>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </Card>
            )}

            {isFeedView && (
              <VehicleActivityFeed
                vehicleId={vehicle.id}
                filter={activeTab as FeedFilter}
                search={serviceSearch}
                workOrders={paginatedServices.records}
                quotes={quotes}
                inspections={inspections ?? []}
                distUnit={distUnit}
                readingLabel={
                  isMarine ? tServices('table.mileageMarine') : tServices('table.mileage')
                }
                owed={glance?.owed}
                currencyCode={currencyCode}
                vehicleMileage={vehicle.mileage}
                jobWarnings={jobWarnings}
              />
            )}

            {activeTab === 'findings' && (
              <FindingsTable
                vehicleId={vehicle.id}
                initial={findingBatch}
                stickyHeaderClassName="top-16 xl:top-0"
                onEditFinding={(f) => {
                  setEditingFinding(f)
                  setShowFindingForm(true)
                }}
                onDeleteFinding={handleDeleteFinding}
                onCreateWorkOrder={handleCreateWorkOrderFromFindings}
                isCreatingWorkOrder={creatingWorkOrder}
              />
            )}

            {activeTab === 'notes' && (
              <NotesTable
                vehicleId={vehicle.id}
                initial={noteBatch}
                stickyHeaderClassName="top-16 xl:top-0"
                onSelectNote={setSelectedNote}
                onTogglePin={handleTogglePin}
                onDeleteNote={handleDeleteNote}
              />
            )}

            {activeTab === 'reminders' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex gap-1 rounded-lg border p-1">
                    {(['active', 'completed', 'all'] as const).map((f) => (
                      <button
                        key={f}
                        onClick={() => setReminderFilter(f)}
                        className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                          reminderFilter === f
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {tr(f)}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredReminders.length === 0 ? (
                  <Card className="border-dashed">
                    <CardContent className="flex flex-col items-center py-12">
                      <Bell className="mb-3 h-10 w-10 text-muted-foreground/40" />
                      <p className="text-sm text-muted-foreground">
                        {reminderFilter === 'active'
                          ? tr('emptyActive')
                          : reminderFilter === 'completed'
                            ? tr('emptyCompleted')
                            : tr('empty')}
                      </p>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-3">
                    {filteredReminders.map((r) => {
                      const urgency = getUrgency(r)
                      return (
                        <Card
                          key={r.id}
                          className={`${
                            urgency === 'overdue'
                              ? 'ring-1 ring-red-500/30'
                              : urgency === 'due-soon'
                                ? 'ring-1 ring-amber-500/30'
                                : ''
                          }`}
                        >
                          <CardContent className="flex items-start justify-between gap-2 p-4">
                            <div className="flex min-w-0 flex-1 items-start gap-3">
                              <button
                                onClick={() => handleToggleReminder(r.id)}
                                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                                  r.isCompleted
                                    ? 'border-primary bg-primary/10'
                                    : 'border-primary/50 hover:bg-primary/10'
                                }`}
                                aria-label={r.title}
                              >
                                {r.isCompleted && <CheckCircle2 className="h-5 w-5 text-primary" />}
                              </button>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p
                                    className={`font-medium ${r.isCompleted ? 'line-through text-muted-foreground' : ''}`}
                                  >
                                    {r.title}
                                  </p>
                                  {urgency === 'overdue' && (
                                    <Badge
                                      variant="destructive"
                                      className="text-[10px] px-1.5 py-0"
                                    >
                                      <AlertTriangle className="mr-0.5 h-3 w-3" />
                                      {tr('overdue')}
                                    </Badge>
                                  )}
                                  {urgency === 'due-soon' && (
                                    <Badge className="bg-amber-500/15 text-amber-600 border-amber-500/20 text-[10px] px-1.5 py-0">
                                      <Clock className="mr-0.5 h-3 w-3" />
                                      {tr('dueSoon')}
                                    </Badge>
                                  )}
                                </div>
                                <p className="text-xs text-muted-foreground">
                                  {r.dueDate &&
                                    tr('due', {
                                      date: r.hasDueTime
                                        ? formatDateTime(new Date(r.dueDate))
                                        : formatDate(new Date(r.dueDate)),
                                    })}
                                  {r.dueMileage &&
                                    `${r.dueDate ? ' · ' : ''}${tr('dueAt', { mileage: formatNumber(r.dueMileage), unit: distUnit })}`}
                                </p>
                                {r.description && (
                                  <p className="mt-1 text-xs text-muted-foreground">
                                    {r.description}
                                  </p>
                                )}
                              </div>
                            </div>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-9 w-9 shrink-0 md:h-7 md:w-7"
                                  aria-label={t('openMenu')}
                                >
                                  <MoreVertical className="h-4 w-4 md:h-3.5 md:w-3.5" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                  onClick={() => {
                                    setEditingReminder(r)
                                    setShowReminderForm(true)
                                  }}
                                >
                                  <Pencil className="mr-2 h-4 w-4" />
                                  {tc('edit')}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  className="text-destructive"
                                  onClick={() => handleDeleteReminder(r)}
                                >
                                  <Trash2 className="mr-2 h-4 w-4" />
                                  {tc('delete')}
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <NewQuoteDialog
        open={showNewQuoteDialog}
        onOpenChange={setShowNewQuoteDialog}
        defaultVehicle={{
          id: vehicle.id,
          make: vehicle.make,
          model: vehicle.model,
          year: vehicle.year,
          licensePlate: vehicle.licensePlate,
          customerId: vehicle.customerId,
          customer: vehicle.customer
            ? { id: vehicle.customer.id, name: vehicle.customer.name }
            : null,
        }}
        defaultCustomer={
          vehicle.customer
            ? {
                id: vehicle.customer.id,
                name: vehicle.customer.name,
                company: vehicle.customer.company,
              }
            : null
        }
      />
      <VehicleForm
        open={showEditForm}
        onOpenChange={(next) => {
          setShowEditForm(next)
          if (!next) setEditFocus(null)
        }}
        focusField={editFocus}
        vehicle={vehicle}
        distanceUnit={distUnit}
        // The page's own confirmation does the deleting.
        onDelete={() => {
          setShowEditForm(false)
          handleDelete()
        }}
      />
      <NoteForm
        vehicleId={vehicle.id}
        open={showNoteForm}
        onOpenChange={setShowNoteForm}
        note={editingNote}
      />
      <Dialog
        open={!!selectedNote}
        onOpenChange={(open) => {
          if (!open) setSelectedNote(null)
        }}
      >
        <DialogContent className="sm:max-w-3xl" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {selectedNote?.isPinned && <Pin className="h-4 w-4 text-primary" />}
              {selectedNote?.title}
            </DialogTitle>
            <p className="text-xs text-muted-foreground">
              {selectedNote?.createdAt && formatDate(new Date(selectedNote.createdAt))}
            </p>
          </DialogHeader>
          <div
            className="notes-content max-h-[60vh] overflow-y-auto text-sm break-all"
            dangerouslySetInnerHTML={{ __html: sanitizeHtml(selectedNote?.content ?? '') }}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              size="sm"
              variant="ghost"
              className="mr-auto text-muted-foreground hover:text-destructive"
              onClick={async () => {
                if (selectedNote && (await handleDeleteNote(selectedNote))) {
                  setSelectedNote(null)
                }
              }}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" />
              {tc('delete')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (selectedNote) {
                  handleTogglePin(selectedNote.id)
                  setSelectedNote(null)
                }
              }}
            >
              <Pin className="mr-1 h-3.5 w-3.5" />
              {selectedNote?.isPinned ? tNotes('unpin') : tNotes('pin')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (selectedNote) {
                  setEditingNote(selectedNote)
                  setSelectedNote(null)
                  setShowNoteForm(true)
                }
              }}
            >
              <Pencil className="mr-1 h-3.5 w-3.5" />
              {t('edit')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <ReminderForm
        vehicleId={vehicle.id}
        open={showReminderForm}
        onOpenChange={setShowReminderForm}
        reminder={editingReminder}
      />
      <FindingForm
        vehicleId={vehicle.id}
        open={showFindingForm}
        onOpenChange={setShowFindingForm}
        finding={editingFinding}
      />
      <NewInspectionDialog
        open={showNewInspection}
        onOpenChange={setShowNewInspection}
        templates={inspectionTemplates || []}
        preselectedVehicle={vehicle}
      />
      <ArchiveVehicleDialog
        open={showArchiveDialog}
        onOpenChange={setShowArchiveDialog}
        vehicleId={vehicle.id}
        vehicleName={`${vehicleNameOf(vehicle)}`}
      />

      {/* Image lightbox */}
      {showImage && vehicle.imageUrl && (
        <div
          data-shortcut-layer
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setShowImage(false)}
        >
          <img
            src={vehicle.imageUrl}
            alt={`${vehicleNameOf(vehicle)}`}
            className="max-h-[90vh] max-w-[90vw] rounded-lg object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  )
}
