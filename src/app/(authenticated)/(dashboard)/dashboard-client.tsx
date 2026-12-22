'use client'

import { DEFAULT_CURRENCY_CODE } from '@/lib/currencies'
import { useTableKeyboardNav } from '@/hooks/use-table-keyboard-nav'
import { interactiveRow } from '@/lib/interactive-row'
import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useFormatter, useTranslations } from 'next-intl'
import { useFormatDate } from '@/lib/use-format-date'
import { AppCard } from '@/components/app-card'
import type { InspectionsDueSummary } from '@/features/vehicles/Actions/inspectionStatusActions'
import { CardEmpty } from '@/components/card-empty'
import { StatTile } from '@/components/stat-tile'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { TableCellLink } from '@/components/table-cell-link'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { StatusBadge } from '@/components/status-badge'
import {
  AlertTriangle,
  ArrowRight,
  Disc3,
  Bell,
  CalendarClock,
  Car,
  Check,
  ClipboardCheck,
  ClipboardList,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Gauge,
  Loader2,
  BellRing,
  MessageSquare,
  Package,
  Settings,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  Users,
  X,
  Trash2,
} from 'lucide-react'
import { useFormatCurrency } from '@/components/currency-settings-context'
import {
  dismissMaintenance,
  undismissMaintenance,
} from '@/features/vehicles/Actions/dismissMaintenance'
import { updateQuoteRequestStatus } from '@/features/inspections/Actions/quoteRequestActions'
import {
  createWorkOrderFromRequest,
  updateServiceRequest,
} from '@/features/customers/Actions/customerActions'
import type { TireHotelSummary } from '@/features/tire-hotel/Actions/getTireHotelSummary'
import { acknowledgeQuoteResponse } from '@/features/quotes/Actions/quoteResponseActions'
import { markNotificationRead } from '@/features/notifications/Actions/notificationActions'
import { useNotificationStore } from '@/features/notifications/store/notificationStore'
import { toast } from 'sonner'
import { convertQuoteToServiceRecord, createQuote } from '@/features/quotes/Actions/quoteActions'
import type { ReactNode } from 'react'
import { DashboardGrid } from '@/features/dashboard/Components/DashboardGrid'
import {
  saveDashboardLayout,
  resetDashboardLayout,
} from '@/features/dashboard/Actions/dashboardLayoutActions'
import {
  DASHBOARD_CARD_IDS,
  DEFAULT_LAYOUT,
  normalizeLayout,
  placeAtBottom,
  type DashboardCardId,
  type DashboardLayout,
} from '@/features/dashboard/dashboard-grid-config'
import { CustomTableCard } from '@/features/dashboard/Components/CustomTableCard'
import { CustomCardDialog } from '@/features/dashboard/Components/CustomCardDialog'
import { deleteDashboardWidget } from '@/features/dashboard/Actions/customCardActions'
import { customCardId, type CustomWidget } from '@/features/dashboard/custom-cards/registry'
import { useConfirm } from '@/components/confirm-dialog'
import { GettingStartedCard } from '@/features/onboarding/Components/GettingStartedCard'
import type { OnboardingChecklistData } from '@/features/onboarding/Actions/checklistActions'
import { useServiceLabels } from '@/features/vehicles/Lib/useServiceLabels'
import { CalendarEventsCard } from '@/features/calendar/Components/CalendarEventsCard'
import { isEventDone } from '@/features/calendar/Components/calendar-utils'
import type { CalendarEvent } from '@/features/calendar/Actions/calendarActions'
import { ServiceRequestFiles } from '@/features/portal/Components/ServiceRequestFiles'
import type { RequestTextParts } from '@/features/portal/Lib/requestText'
import { typedVehicleOf } from '@/features/quotes/Lib/typedVehicle'
import { ConvertTypedQuoteDialog } from '@/features/quotes/Components/ConvertTypedQuoteDialog'
import { vehicleName } from '@/lib/vehicle-name'

interface ServiceItem {
  id: string
  title: string
  status: string
  techName: string | null
  totalAmount: number
  cost: number
  serviceDate: Date
  startDateTime: Date | null
  customer: { id: string; name: string } | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
    customer: { id: string; name: string } | null
  } | null
}

interface DashboardStats {
  isAdmin: boolean
  activeJobs: number
  pendingJobs: number
  totalParts: number
  /** Parts at or below their reorder point (minQuantity). */
  lowStockParts: number
  totalCustomers: number
  todaysServices: ServiceItem[]
  recentServices: ServiceItem[]
}

interface ReminderItem {
  id: string
  title: string
  description: string | null
  dueDate: Date | null
  dueMileage: number | null
  customer: { id: string; name: string } | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
  } | null
}

interface VehicleDueForService {
  vehicleId: string
  make: string
  model: string
  year: number
  licensePlate: string | null
  predictedMileage: number
  lastServiceMileage: number
  mileageSinceLastService: number
  serviceInterval: number
  status: 'overdue' | 'approaching'
  confidencePercent: number
}

interface DismissedMaintenanceVehicle {
  vehicleId: string
  make: string
  model: string
  year: number
  licensePlate: string | null
  dismissedAt: Date | null
}

interface DashboardInspection {
  id: string
  status: string
  createdAt: Date
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
  }
  template: { id: string; name: string }
  items: { id: string; condition: string }[]
}

interface DashboardServiceRequest {
  id: string
  description: string
  /** The description taken apart by the page: the quick choice, and the customer's words. */
  words?: RequestTextParts
  preferredDate: Date | null
  /** Photos and video the customer sent from the portal, as stored file urls. */
  attachments?: string[]
  createdAt: Date
  customer: { id: string; name: string } | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
  } | null
}

interface DashboardQuoteRequest {
  id: string
  status: string
  message: string | null
  selectedItemIds: string[]
  createdAt: Date
  inspection: {
    id: string
    vehicle: {
      id: string
      make: string
      model: string
      year: number
      licensePlate: string | null
      customer: { id: string; name: string } | null
    }
    items: { id: string; name: string; section: string; condition: string; notes: string | null }[]
  }
}

interface DashboardQuoteResponse {
  id: string
  title: string
  quoteNumber: string | null
  status: string
  customerMessage: string | null
  totalAmount: number
  updatedAt: Date
  vehicleId: string | null
  customer: { name: string } | null
  vehicle: { id: string; make: string; model: string; year: number } | null
  /** Whose quote it is, and a vehicle that is only on it. */
  customerId?: string | null
  typedVehicleYear?: number | null
  typedVehicleMake?: string | null
  typedVehicleModel?: string | null
  typedVehiclePlate?: string | null
  typedVehicleVin?: string | null
}

interface SmsThread {
  customerId: string
  customerName: string
  customerPhone: string | null
  lastMessage: {
    id: string
    body: string
    direction: string
    status: string
    createdAt: string | Date
  }
}

interface DashboardNotification {
  id: string
  type: string
  title: string
  message: string
  entityType: string
  entityId: string
  entityUrl: string
  read: boolean
  createdAt: string | Date
}

interface DashboardObservation {
  id: string
  description: string
  severity: string
  notes: string | null
  createdAt: string | Date
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
  }
}

const observationSeverityColors: Record<string, string> = {
  urgent: 'bg-red-500/10 text-red-500 border-red-500/20',
  needs_work: 'bg-amber-500/10 text-amber-600 border-amber-500/20',
  monitor: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
}

/**
 * What a customer wrote in a request from the portal. The quick choice they
 * picked ("Something is wrong") is stored as the first line: it gets a line
 * of its own, so it does not run into their words.
 */
function RequestWords({ text, words }: { text: string; words?: RequestTextParts }) {
  const { topic, body } = words ?? { topic: null, body: text }
  return (
    <div className="mt-1.5 text-xs">
      {topic && (
        <p data-request-topic className="truncate font-medium">
          {topic}
        </p>
      )}
      <p className="line-clamp-2 text-muted-foreground">{body}</p>
    </div>
  )
}

export function DashboardClient({
  stats,
  currencyCode = DEFAULT_CURRENCY_CODE,
  upcomingReminders = [],
  vehiclesDueForService = [],
  dismissedMaintenanceVehicles = [],
  unitSystem = 'imperial',
  inProgressInspections = [],
  completedInspections = [],
  serviceRequests = [],
  quoteRequests = [],
  quoteResponses = [],
  smsThreads = [],
  smsEnabled = false,
  notifications = [],
  recentAuditLogs = [],
  recentObservations = [],
  initialLayout = null,
  customWidgets = [],
  onboardingChecklist = null,
  tireHotelSummary = null,
  inspectionsDue = null,
  calendarEvents = null,
}: {
  stats: DashboardStats
  currencyCode?: string
  upcomingReminders?: ReminderItem[]
  vehiclesDueForService?: VehicleDueForService[]
  dismissedMaintenanceVehicles?: DismissedMaintenanceVehicle[]
  unitSystem?: 'metric' | 'imperial'
  inProgressInspections?: DashboardInspection[]
  completedInspections?: DashboardInspection[]
  /** Null when the customer portal is off, which hides the card entirely. */
  serviceRequests?: DashboardServiceRequest[] | null
  quoteRequests?: DashboardQuoteRequest[]
  quoteResponses?: DashboardQuoteResponse[]
  smsThreads?: SmsThread[]
  smsEnabled?: boolean
  notifications?: DashboardNotification[]
  recentAuditLogs?: {
    id: string
    timestamp: string | Date
    action: string
    entity: string | null
    entityId: string | null
    message: string | null
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    metadata?: any
    user: { id: string; name: string | null; email: string | null } | null
    /** The page of the record the row is about, while that record exists. */
    href?: string | null
  }[]
  recentObservations?: DashboardObservation[]
  initialLayout?: unknown
  customWidgets?: CustomWidget[]
  onboardingChecklist?: OnboardingChecklistData | null
  tireHotelSummary?: TireHotelSummary | null
  /** Null until a registry has put an inspection date on a vehicle, which hides the card. */
  inspectionsDue?: InspectionsDueSummary | null
  /** The days ahead on the calendar. Null when this role may not open the calendar, which hides the card. */
  calendarEvents?: { events: CalendarEvent[]; todayKey: string; days: number } | null
}) {
  const formatCurrency = useFormatCurrency()
  const t = useTranslations('dashboard')
  const format = useFormatter()
  const tcm = useTranslations('common.contextMenu')
  const serviceLabel = useServiceLabels()
  const tAudit = useTranslations('audit')
  // Empty-state actions reuse the labels their own sections already ship,
  // so a card with nothing in it can still offer the next step without
  // adding a translation key to twelve locales.
  const tVehicles = useTranslations('vehicles')
  const tInspections = useTranslations('inspections')
  const tMessages = useTranslations('messages')
  const tWorkOrders = useTranslations('workOrders')
  // The customer page already ships every label a service request needs.
  const tCustomerRequests = useTranslations('customers.serviceRequests')
  // An observation's severity is stored as a key ("needs_work"); the work
  // order and the observations page call it High, Medium or Low.
  const severityLabel = (severity: string) => {
    const key = `findings.severity.${severity}`
    return tVehicles.has(key) ? tVehicles(key as 'findings.severity.urgent') : severity
  }
  const distUnit = unitSystem === 'metric' ? 'km' : 'mi'
  const router = useRouter()
  const { formatDate } = useFormatDate()
  const [navigatingId, setNavigatingId] = useState<string | null>(null)
  const recentNav = useTableKeyboardNav()
  const activeNav = useTableKeyboardNav()
  const obsNav = useTableKeyboardNav()
  const [dismissingId, setDismissingId] = useState<string | null>(null)
  // A dismissed response leaves the list at once rather than waiting for the
  // server's next render of it, and comes back if the dismissal is refused.
  const [dismissedResponseIds, setDismissedResponseIds] = useState<string[]>([])
  // An accepted quote whose vehicle is only on the quote, being converted.
  const [convertingResponse, setConvertingResponse] = useState<DashboardQuoteResponse | null>(null)
  const convertingVehicle = convertingResponse && typedVehicleOf(convertingResponse)
  const visibleQuoteResponses = quoteResponses.filter((r) => !dismissedResponseIds.includes(r.id))
  const [maintenanceTab, setMaintenanceTab] = useState<'active' | 'dismissed'>('active')
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [, startTransition] = useTransition()
  // Grid layout: per-user, server-persisted. sms and notifications are
  // mutually exclusive cards, so one of them is never available.
  const confirm = useConfirm()
  const [widgets, setWidgets] = useState<CustomWidget[]>(customWidgets)
  const [layout, setLayout] = useState<DashboardLayout>(() =>
    normalizeLayout(
      initialLayout,
      customWidgets.map((w) => customCardId(w.id))
    )
  )
  const [editing, setEditing] = useState(false)
  const [cardDialogOpen, setCardDialogOpen] = useState(false)
  const [editingWidget, setEditingWidget] = useState<CustomWidget | null>(null)
  const excludedCard: DashboardCardId = smsEnabled ? 'notifications' : 'sms'
  // The getting-started card is offered only while the server says it should
  // show (new org, steps open or done state not yet dismissed).
  // A card whose node renders null still reserves its grid slot, so anything
  // conditional has to be excluded here rather than returned as null.
  const excludedIds = new Set<DashboardCardId>([
    excludedCard,
    ...(onboardingChecklist ? [] : (['gettingStarted'] as const)),
    ...(tireHotelSummary ? [] : (['tireHotel'] as const)),
    ...(inspectionsDue ? [] : (['inspectionsDue'] as const)),
    ...(serviceRequests ? [] : (['serviceRequests'] as const)),
    ...(calendarEvents ? [] : (['calendarEvents'] as const)),
  ])
  const availableIds = DASHBOARD_CARD_IDS.filter((id) => !excludedIds.has(id))
  const hiddenSet = new Set<string>(layout.hidden)
  const visibleIds = [...availableIds, ...widgets.map((w) => customCardId(w.id))].filter(
    (id) => !hiddenSet.has(id)
  )

  const persistLayout = (next: DashboardLayout) => {
    setLayout(next)
    void saveDashboardLayout(next)
  }
  const commitCards = (cards: DashboardLayout['cards']) => persistLayout({ ...layout, cards })
  const toggleCard = (id: string) =>
    persistLayout({
      ...layout,
      hidden: hiddenSet.has(id) ? layout.hidden.filter((h) => h !== id) : [...layout.hidden, id],
    })
  const handleResetLayout = () => {
    setLayout(
      normalizeLayout(
        DEFAULT_LAYOUT,
        widgets.map((w) => customCardId(w.id))
      )
    )
    void resetDashboardLayout()
  }

  const handleWidgetSaved = (w: CustomWidget) => {
    setWidgets((prev) =>
      prev.some((p) => p.id === w.id) ? prev.map((p) => (p.id === w.id ? w : p)) : [...prev, w]
    )
    const cid = customCardId(w.id)
    if (!layout.cards[cid]) {
      persistLayout({
        ...layout,
        cards: { ...layout.cards, [cid]: placeAtBottom(layout.cards) },
      })
    }
  }

  const handleDeleteWidget = async (w: CustomWidget) => {
    const ok = await confirm({
      title: t('customCards.deleteConfirmTitle'),
      description: t('customCards.deleteConfirmDescription', { name: w.name }),
      confirmLabel: t('customCards.deleteCard'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    const result = await deleteDashboardWidget(w.id)
    if (!result.success) {
      toast.error(result.error || t('customCards.saveError'))
      return
    }
    setWidgets((prev) => prev.filter((p) => p.id !== w.id))
    const cid = customCardId(w.id)
    const cards = { ...layout.cards }
    delete cards[cid]
    persistLayout({
      ...layout,
      cards,
      hidden: layout.hidden.filter((h) => h !== cid),
    })
  }

  const formatRelativeTime = (date: string | Date) => {
    const now = new Date()
    const d = new Date(date)
    const diffMs = now.getTime() - d.getTime()
    const diffMins = Math.floor(diffMs / 60000)
    const diffHours = Math.floor(diffMs / 3600000)
    const diffDays = Math.floor(diffMs / 86400000)

    if (diffMins < 1) return t('relativeTime.now')
    if (diffMins < 60) return t('relativeTime.minutes', { count: diffMins })
    if (diffHours < 24) return t('relativeTime.hours', { count: diffHours })
    if (diffDays < 7) return t('relativeTime.days', { count: diffDays })
    return formatDate(d)
  }

  /**
   * Cards with nothing to show. They render at the grid's minimum height
   * instead of their stored one, so a quiet shop does not get a screen of
   * blank panels. Custom cards fetch their own rows and are never listed
   * here; the getting-started checklist is always worth its space.
   */
  const emptyCardIds = [
    vehiclesDueForService.length === 0 && dismissedMaintenanceVehicles.length === 0
      ? 'maintenance'
      : null,
    !calendarEvents?.events.some((e) => !isEventDone(e)) ? 'calendarEvents' : null,
    upcomingReminders.length === 0 ? 'reminders' : null,
    smsThreads.length === 0 ? 'sms' : null,
    notifications.length === 0 ? 'notifications' : null,
    inProgressInspections.length === 0 && completedInspections.length === 0 ? 'inspections' : null,
    !serviceRequests || serviceRequests.length === 0 ? 'serviceRequests' : null,
    quoteRequests.length === 0 ? 'quoteRequests' : null,
    visibleQuoteResponses.length === 0 ? 'quoteResponses' : null,
    stats.recentServices.length === 0 ? 'recentCompleted' : null,
    stats.todaysServices.length === 0 ? 'activeJobs' : null,
    recentAuditLogs.length === 0 ? 'recentActivity' : null,
    recentObservations.length === 0 ? 'recentObservations' : null,
  ].filter((id): id is string => id !== null)

  const [requestActionId, setRequestActionId] = useState<string | null>(null)

  /** Turn a portal request into a draft job and open it, as the customer page does. */
  const handleCreateWorkOrderFromRequest = async (requestId: string) => {
    setRequestActionId(requestId)
    const result = await createWorkOrderFromRequest(requestId)
    setRequestActionId(null)
    if (result.success && result.data) {
      toast.success(tCustomerRequests('workOrderCreated'))
      router.push(`/vehicles/${result.data.vehicleId}/service/${result.data.serviceRecordId}`)
      return
    }
    toast.error(result.error ?? tCustomerRequests('workOrderError'))
  }

  const handleDismissServiceRequest = async (requestId: string) => {
    setRequestActionId(requestId)
    const result = await updateServiceRequest(requestId, { status: 'dismissed' })
    setRequestActionId(null)
    if (result.success) {
      toast.success(tCustomerRequests('requestDismissed'))
      router.refresh()
      return
    }
    toast.error(result.error ?? tCustomerRequests('dismissError'))
  }

  /** The one next step an empty card offers, styled the same everywhere. */
  const emptyAction = (label: string, href: string) => (
    <Button
      variant="outline"
      size="sm"
      className="h-7 gap-1.5 text-xs"
      onClick={() => router.push(href)}
    >
      <Plus className="h-3.5 w-3.5" />
      {label}
    </Button>
  )

  const handleDismiss = async (vehicleId: string) => {
    setDismissingId(vehicleId)
    // An action that cannot reach the server throws instead of answering, so
    // it is caught and reported the way a refusal is.
    const result = await dismissMaintenance(vehicleId).catch(() => null)
    setDismissingId(null)
    if (result?.success) router.refresh()
    else toast.error(result?.error || t('maintenance.dismissError'))
  }

  const handleRestore = async (vehicleId: string) => {
    setRestoringId(vehicleId)
    await undismissMaintenance(vehicleId)
    setRestoringId(null)
    router.refresh()
  }

  return (
    <TooltipProvider>
      <div className="space-y-4">
        {/* Quick stats row */}
        <div
          className={`grid grid-cols-2 gap-2 ${stats.isAdmin ? (stats.lowStockParts > 0 ? 'sm:grid-cols-5' : 'sm:grid-cols-4') : 'sm:grid-cols-2'}`}
        >
          <StatTile
            href="/work-orders?status=active"
            label={t('stats.activeJobs')}
            value={stats.activeJobs}
            icon={ClipboardList}
          />
          <StatTile
            href="/work-orders?status=pending"
            label={t('stats.pending')}
            value={stats.pendingJobs}
            icon={Clock}
          />
          {stats.isAdmin && (
            <StatTile
              href="/inventory"
              label={t('stats.totalParts')}
              value={stats.totalParts}
              icon={Package}
            />
          )}
          {stats.isAdmin && stats.lowStockParts > 0 && (
            <StatTile
              href="/inventory?lowStock=1"
              label={t('stats.lowStock')}
              value={stats.lowStockParts}
              icon={AlertTriangle}
              tone="warning"
            />
          )}
          {stats.isAdmin && (
            <StatTile
              href="/customers"
              label={t('stats.totalCustomers')}
              value={stats.totalCustomers}
              icon={Users}
            />
          )}
        </div>

        {/* Dashboard controls, sitting above the grid they act on. */}
        <div className="flex items-center justify-end gap-2">
          {editing ? (
            <>
              <p className="mr-auto hidden text-xs text-muted-foreground sm:block">
                {t('editHint')}
              </p>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5">
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    {t('showCards')} ({visibleIds.length}/{availableIds.length})
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-56 p-3">
                  <p className="text-sm font-medium mb-2">{t('showCards')}</p>
                  <div className="space-y-2">
                    {availableIds.map((id) => (
                      <label
                        key={id}
                        className="flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="text-sm">{t(`cards.${id}`)}</span>
                        <Switch
                          size="sm"
                          checked={!hiddenSet.has(id)}
                          onCheckedChange={() => toggleCard(id)}
                        />
                      </label>
                    ))}
                    {widgets.map((w) => (
                      <label
                        key={w.id}
                        className="flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate text-sm">{w.name}</span>
                        <Switch
                          size="sm"
                          checked={!hiddenSet.has(customCardId(w.id))}
                          onCheckedChange={() => toggleCard(customCardId(w.id))}
                        />
                      </label>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1.5"
                onClick={() => {
                  setEditingWidget(null)
                  setCardDialogOpen(true)
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                {t('customCards.addCard')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1.5"
                onClick={handleResetLayout}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t('resetLayout')}
              </Button>
              <Button size="sm" className="h-8 text-xs gap-1.5" onClick={() => setEditing(false)}>
                <Check className="h-3.5 w-3.5" />
                {t('doneEditing')}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setEditing(true)}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {t('customize')}
            </Button>
          )}
        </div>

        {/* Card grid: nodes keyed by card id, rendered by DashboardGrid in the
          user's saved arrangement */}
        {(() => {
          const cardNodes: Partial<Record<string, ReactNode>> = {
            // First-run checklist
            ...(onboardingChecklist
              ? { gettingStarted: <GettingStartedCard data={onboardingChecklist} /> }
              : {}),
            // Vehicles Due for Service
            maintenance: (
              <AppCard
                icon={Gauge}
                title={t('maintenance.title')}
                description={t('maintenance.description')}
                action={
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-foreground"
                        onClick={() => router.push('/settings/maintenance')}
                        aria-label={t('maintenance.settingsAriaLabel')}
                      >
                        <Settings className="h-3.5 w-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t('maintenance.settingsAriaLabel')}</TooltipContent>
                  </Tooltip>
                }
                subheader={
                  // Filter chips, not a call to action: a solid primary fill
                  // here outshouted the overdue vehicle listed below it.
                  <div className="flex gap-1">
                    <Button
                      variant={maintenanceTab === 'active' ? 'secondary' : 'ghost'}
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => setMaintenanceTab('active')}
                    >
                      {t('maintenance.active')} ({vehiclesDueForService.length})
                    </Button>
                    <Button
                      variant={maintenanceTab === 'dismissed' ? 'secondary' : 'ghost'}
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => setMaintenanceTab('dismissed')}
                    >
                      {t('maintenance.dismissedTab')} ({dismissedMaintenanceVehicles.length})
                    </Button>
                  </div>
                }
                contentClassName="p-0"
                footer={
                  <button
                    type="button"
                    onClick={() => router.push('/vehicles')}
                    className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                  >
                    {t('viewAll')}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                }
              >
                {maintenanceTab === 'active' && (
                  <div className={vehiclesDueForService.length === 0 ? 'h-full' : 'divide-y'}>
                    {vehiclesDueForService.length === 0 ? (
                      <CardEmpty icon={Gauge} title={t('maintenance.noActive')} />
                    ) : (
                      vehiclesDueForService.map((v) => (
                        <div
                          key={v.vehicleId}
                          className="flex items-center justify-between px-5 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                          {...interactiveRow(() => router.push(`/vehicles/${v.vehicleId}`))}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                                v.status === 'overdue' ? 'bg-red-500/10' : 'bg-amber-500/10'
                              }`}
                            >
                              {v.status === 'overdue' ? (
                                <AlertTriangle className="h-4 w-4 text-red-500" />
                              ) : (
                                <Clock className="h-4 w-4 text-amber-500" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-sm truncate">{vehicleName(v)}</p>
                              <p className="text-xs text-muted-foreground truncate">
                                {v.licensePlate && `${v.licensePlate} · `}
                                {t('maintenance.estimated', {
                                  mileage: format.number(v.predictedMileage),
                                  unit: distUnit,
                                })}
                                {' · '}
                                {t('maintenance.sinceLastService', {
                                  mileage: format.number(v.mileageSinceLastService),
                                  unit: distUnit,
                                })}
                                {' · '}
                                {t('maintenance.certainty', { percent: v.confidencePercent })}
                              </p>
                            </div>
                          </div>
                          <div className="shrink-0 ml-3 flex items-center gap-1.5">
                            {v.status === 'overdue' ? (
                              <Badge variant="destructive" className="text-[10px]">
                                {t('maintenance.overdue')}
                              </Badge>
                            ) : (
                              <Badge className="bg-amber-500/15 text-amber-600 border-amber-500/20 text-[10px]">
                                {t('maintenance.approaching')}
                              </Badge>
                            )}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6 text-muted-foreground hover:text-foreground"
                                  disabled={dismissingId === v.vehicleId}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleDismiss(v.vehicleId)
                                  }}
                                  aria-label={t('maintenance.dismissAriaLabel')}
                                >
                                  {dismissingId === v.vehicleId ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <X className="h-3.5 w-3.5" />
                                  )}
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t('maintenance.dismissAriaLabel')}</TooltipContent>
                            </Tooltip>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
                {maintenanceTab === 'dismissed' && (
                  <div
                    className={dismissedMaintenanceVehicles.length === 0 ? 'h-full' : 'divide-y'}
                  >
                    {dismissedMaintenanceVehicles.length === 0 && (
                      <CardEmpty icon={EyeOff} title={t('maintenance.noDismissed')} />
                    )}
                    {dismissedMaintenanceVehicles.map((v) => (
                      <div
                        key={v.vehicleId}
                        className="flex items-center justify-between px-5 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                        {...interactiveRow(() => router.push(`/vehicles/${v.vehicleId}`))}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                            <EyeOff className="h-4 w-4 text-muted-foreground" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-sm truncate">{vehicleName(v)}</p>
                            <p className="text-xs text-muted-foreground truncate">
                              {v.licensePlate && `${v.licensePlate} · `}
                              {v.dismissedAt &&
                                t('maintenance.dismissedOn', {
                                  date: formatDate(new Date(v.dismissedAt)),
                                })}
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 shrink-0 ml-3 text-xs text-muted-foreground hover:text-foreground"
                          disabled={restoringId === v.vehicleId}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleRestore(v.vehicleId)
                          }}
                        >
                          {restoringId === v.vehicleId ? (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Undo2 className="mr-1 h-3.5 w-3.5" />
                          )}
                          {t('maintenance.restore')}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </AppCard>
            ),

            // The days ahead on the calendar (only offered when it may be read; see availableIds)
            calendarEvents: calendarEvents ? (
              <CalendarEventsCard
                events={calendarEvents.events}
                todayKey={calendarEvents.todayKey}
                days={calendarEvents.days}
                currencyCode={currencyCode}
              />
            ) : null,

            // Upcoming Reminders
            reminders: (
              <AppCard
                icon={Bell}
                title={t('reminders.title')}
                badge={upcomingReminders.length || undefined}
                contentClassName="p-0"
                footer={
                  upcomingReminders.length === 0 ? undefined : (
                    <button
                      type="button"
                      onClick={() => router.push('/reminders')}
                      className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                    >
                      {t('viewAll')}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )
                }
              >
                {upcomingReminders.length === 0 ? (
                  <CardEmpty
                    icon={Bell}
                    title={t('reminders.noData')}
                    action={emptyAction(tVehicles('reminders.addReminder'), '/reminders')}
                  />
                ) : (
                  <div className="divide-y">
                    {upcomingReminders.map((r) => {
                      const now = new Date()
                      const sevenDaysFromNow = new Date(now)
                      sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7)
                      const isOverdue = r.dueDate && new Date(r.dueDate) < now
                      const isDueSoon =
                        r.dueDate && !isOverdue && new Date(r.dueDate) <= sevenDaysFromNow

                      return (
                        <div
                          key={r.id}
                          className="flex items-center justify-between px-5 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                          {...interactiveRow(() =>
                            router.push(
                              r.vehicle ? `/vehicles/${r.vehicle.id}?tab=reminders` : '/reminders'
                            )
                          )}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                                isOverdue
                                  ? 'bg-red-500/10'
                                  : isDueSoon
                                    ? 'bg-amber-500/10'
                                    : 'bg-primary/10'
                              }`}
                            >
                              {isOverdue ? (
                                <AlertTriangle className="h-4 w-4 text-red-500" />
                              ) : isDueSoon ? (
                                <Clock className="h-4 w-4 text-amber-500" />
                              ) : (
                                <Bell className="h-4 w-4 text-primary" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-sm truncate">{r.title}</p>
                              <p className="text-xs text-muted-foreground truncate">
                                {r.vehicle
                                  ? `${vehicleName(r.vehicle)}${r.vehicle.licensePlate ? ` · ${r.vehicle.licensePlate}` : ''}`
                                  : (r.customer?.name ?? '')}
                              </p>
                            </div>
                          </div>
                          <div className="shrink-0 ml-3">
                            {isOverdue && (
                              <Badge variant="destructive" className="text-[10px]">
                                {t('reminders.overdue')}
                              </Badge>
                            )}
                            {isDueSoon && (
                              <Badge className="bg-amber-500/15 text-amber-600 border-amber-500/20 text-[10px]">
                                {t('reminders.dueSoon')}
                              </Badge>
                            )}
                            {r.dueDate && !isOverdue && !isDueSoon && (
                              <span className="text-xs text-muted-foreground">
                                {formatDate(new Date(r.dueDate))}
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </AppCard>
            ),

            // SMS Messages (only offered when SMS is enabled; see availableIds)
            sms: (
              <AppCard
                icon={MessageSquare}
                title={t('messages.title')}
                badge={smsThreads.length || undefined}
                contentClassName="p-0"
                footer={
                  smsThreads.length === 0 ? undefined : (
                    <button
                      type="button"
                      onClick={() => router.push('/messages')}
                      className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                    >
                      {t('messages.viewAll')}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )
                }
              >
                {smsThreads.length === 0 ? (
                  <CardEmpty
                    icon={MessageSquare}
                    title={t('messages.noData')}
                    action={emptyAction(tMessages('compose.newMessage'), '/messages')}
                  />
                ) : (
                  <div className="divide-y">
                    {smsThreads.map((thread) => (
                      <div
                        key={thread.customerId}
                        className="flex items-center justify-between px-5 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                        {...interactiveRow(() =>
                          router.push(`/messages?customerId=${thread.customerId}`)
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                            <MessageSquare className="h-4 w-4 text-primary" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-sm truncate">{thread.customerName}</p>
                            <p className="text-xs text-muted-foreground truncate">
                              {thread.lastMessage.direction === 'outbound' ? t('messages.you') : ''}
                              {thread.lastMessage.body}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 ml-3 text-xs text-muted-foreground">
                          {formatRelativeTime(thread.lastMessage.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </AppCard>
            ),

            // Recent Notifications (only offered when SMS is not configured)
            notifications: (
              <AppCard
                icon={BellRing}
                title={t('notifications.title')}
                badge={notifications.length || undefined}
                contentClassName="p-0"
              >
                {notifications.length === 0 ? (
                  <CardEmpty icon={BellRing} title={t('notifications.noData')} />
                ) : (
                  <div className="divide-y">
                    {notifications.slice(0, 5).map((n) => (
                      <div
                        key={n.id}
                        className="flex items-center justify-between px-5 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                        {...interactiveRow(() => {
                          // Opening one from here reads it, as the bell does.
                          if (!n.read) {
                            useNotificationStore.getState().markRead(n.id)
                            void markNotificationRead(n.id)
                          }
                          router.push(n.entityUrl)
                        })}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${n.read ? 'bg-muted' : 'bg-primary/10'}`}
                          >
                            <BellRing
                              className={`h-4 w-4 ${n.read ? 'text-muted-foreground' : 'text-primary'}`}
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-sm truncate">{n.title}</p>
                            <p className="text-xs text-muted-foreground truncate">{n.message}</p>
                          </div>
                        </div>
                        <span className="shrink-0 ml-3 text-xs text-muted-foreground">
                          {formatRelativeTime(n.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </AppCard>
            ),

            // Inspections
            inspections: (
              <AppCard
                icon={ClipboardCheck}
                title={t('inspections.title')}
                contentClassName="p-0"
                footer={
                  inProgressInspections.length === 0 &&
                  completedInspections.length === 0 ? undefined : (
                    <button
                      type="button"
                      onClick={() => router.push('/inspections')}
                      className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                    >
                      {t('viewAll')}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )
                }
              >
                {inProgressInspections.length === 0 && completedInspections.length === 0 ? (
                  <CardEmpty
                    icon={ClipboardCheck}
                    title={t('inspections.noData')}
                    action={emptyAction(tInspections('list.new'), '/inspections')}
                  />
                ) : (
                  <div className="divide-y">
                    {inProgressInspections.map((insp) => {
                      const total = insp.items.length
                      const pass = insp.items.filter((i) => i.condition === 'pass').length
                      const fail = insp.items.filter((i) => i.condition === 'fail').length
                      const attention = insp.items.filter((i) => i.condition === 'attention').length
                      const inspected = pass + fail + attention

                      return (
                        <div
                          key={insp.id}
                          className="flex items-center justify-between px-5 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                          {...interactiveRow(() => router.push(`/inspections/${insp.id}`))}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-500/10">
                              <ClipboardCheck className="h-4 w-4 text-blue-500" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-sm truncate">
                                {vehicleName(insp.vehicle)}
                              </p>
                              <p className="text-xs text-muted-foreground truncate">
                                {insp.vehicle.licensePlate && `${insp.vehicle.licensePlate} · `}
                                {insp.template.name} ·{' '}
                                {t('inspections.itemCount', { inspected, total })}
                              </p>
                            </div>
                          </div>
                          <div className="shrink-0 ml-3 flex items-center gap-2">
                            {total > 0 && (
                              <div className="hidden sm:flex h-2 w-20 overflow-hidden rounded-full bg-gray-200">
                                <div
                                  className="bg-emerald-500"
                                  style={{ width: `${(pass / total) * 100}%` }}
                                />
                                <div
                                  className="bg-red-500"
                                  style={{ width: `${(fail / total) * 100}%` }}
                                />
                                <div
                                  className="bg-amber-500"
                                  style={{ width: `${(attention / total) * 100}%` }}
                                />
                              </div>
                            )}
                            <Badge className="bg-blue-500/15 text-blue-600 border-blue-500/20 text-[10px]">
                              {t('inspections.inProgress')}
                            </Badge>
                          </div>
                        </div>
                      )
                    })}
                    {completedInspections.map((insp) => {
                      const total = insp.items.length
                      const pass = insp.items.filter((i) => i.condition === 'pass').length
                      const fail = insp.items.filter((i) => i.condition === 'fail').length
                      const attention = insp.items.filter((i) => i.condition === 'attention').length

                      return (
                        <div
                          key={insp.id}
                          className="flex items-center justify-between px-5 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                          {...interactiveRow(() => router.push(`/inspections/${insp.id}`))}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10">
                              <Check className="h-4 w-4 text-emerald-500" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-sm truncate">
                                {vehicleName(insp.vehicle)}
                              </p>
                              <p className="text-xs text-muted-foreground truncate">
                                {insp.vehicle.licensePlate && `${insp.vehicle.licensePlate} · `}
                                {insp.template.name} · {formatDate(new Date(insp.createdAt))}
                              </p>
                            </div>
                          </div>
                          <div className="shrink-0 ml-3 flex items-center gap-2">
                            {total > 0 && (
                              <div className="hidden sm:flex h-2 w-20 overflow-hidden rounded-full bg-gray-200">
                                <div
                                  className="bg-emerald-500"
                                  style={{ width: `${(pass / total) * 100}%` }}
                                />
                                <div
                                  className="bg-red-500"
                                  style={{ width: `${(fail / total) * 100}%` }}
                                />
                                <div
                                  className="bg-amber-500"
                                  style={{ width: `${(attention / total) * 100}%` }}
                                />
                              </div>
                            )}
                            <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-500/20 text-[10px]">
                              {t('inspections.completed')}
                            </Badge>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </AppCard>
            ),

            // Quote Requests
            // Portal service requests: a customer asking for work. Reuses the
            // labels and the two actions the customer page already has, so a
            // request can be turned into a job without leaving the dashboard.
            serviceRequests: (
              <AppCard
                icon={CalendarClock}
                title={t('serviceRequests.title')}
                badge={serviceRequests?.length || undefined}
                description={t('serviceRequests.description')}
                contentClassName="p-0"
                footer={
                  !serviceRequests || serviceRequests.length === 0 ? undefined : (
                    <button
                      type="button"
                      onClick={() => router.push('/customers')}
                      className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                    >
                      {t('viewAll')}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )
                }
              >
                {!serviceRequests || serviceRequests.length === 0 ? (
                  <CardEmpty icon={CalendarClock} title={t('serviceRequests.noData')} />
                ) : (
                  <div className="divide-y">
                    {serviceRequests.map((req) => (
                      <div key={req.id} className="px-5 py-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {req.vehicle
                                ? `${vehicleName(req.vehicle)}`
                                : (req.customer?.name ?? '')}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {req.vehicle?.licensePlate && `${req.vehicle.licensePlate} · `}
                              {req.customer?.name}
                            </p>
                          </div>
                          <Badge variant="secondary" className="shrink-0 text-[10px]">
                            {tCustomerRequests('statusNew')}
                          </Badge>
                        </div>
                        <RequestWords text={req.description} words={req.words} />
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                          <span>
                            {tCustomerRequests('submitted', {
                              date: formatDate(new Date(req.createdAt)),
                            })}
                          </span>
                          {req.preferredDate && (
                            <span className="font-medium text-foreground">
                              {tCustomerRequests('preferred', {
                                date: formatDate(new Date(req.preferredDate)),
                              })}
                            </span>
                          )}
                          <ServiceRequestFiles urls={req.attachments} compact />
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <Button
                            size="sm"
                            className="h-7 text-xs"
                            disabled={requestActionId === req.id}
                            onClick={() => handleCreateWorkOrderFromRequest(req.id)}
                          >
                            {requestActionId === req.id ? (
                              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Plus className="mr-1 h-3.5 w-3.5" />
                            )}
                            {tCustomerRequests('createWorkOrder')}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-muted-foreground hover:text-foreground"
                            disabled={requestActionId === req.id}
                            onClick={() => handleDismissServiceRequest(req.id)}
                          >
                            <X className="mr-1 h-3.5 w-3.5" />
                            {tCustomerRequests('dismiss')}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </AppCard>
            ),

            quoteRequests: (
              <AppCard
                icon={FileText}
                title={t('quoteRequests.title')}
                badge={quoteRequests.length || undefined}
                description={t('quoteRequests.description')}
                contentClassName="p-0"
                footer={
                  <button
                    type="button"
                    onClick={() => router.push('/inspections')}
                    className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                  >
                    {t('viewAll')}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                }
              >
                {quoteRequests.length === 0 ? (
                  <CardEmpty icon={FileText} title={t('quoteRequests.noData')} />
                ) : (
                  <div className="divide-y">
                    {quoteRequests.map((req) => {
                      const selectedItems = req.inspection.items.filter((i) =>
                        req.selectedItemIds.includes(i.id)
                      )
                      return (
                        <div key={req.id} className="flex items-center justify-between px-5 py-3">
                          <div
                            className="flex items-center gap-3 min-w-0 cursor-pointer hover:opacity-80"
                            {...interactiveRow(() =>
                              router.push(`/inspections/${req.inspection.id}`)
                            )}
                          >
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                              <FileText className="h-4 w-4 text-primary" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-sm truncate">
                                {vehicleName(req.inspection.vehicle)}
                              </p>
                              <p className="text-xs text-muted-foreground truncate">
                                {req.inspection.vehicle.customer?.name &&
                                  `${req.inspection.vehicle.customer.name} · `}
                                {t('quoteRequests.itemsRequested', { count: selectedItems.length })}
                                {req.message && ` · "${req.message}"`}
                              </p>
                            </div>
                          </div>
                          <div className="shrink-0 ml-3 flex items-center gap-1.5">
                            <Badge className="bg-primary/10 text-primary border-primary/20 text-[10px]">
                              {t('quoteRequests.pending')}
                            </Badge>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs"
                              onClick={() => {
                                startTransition(async () => {
                                  await updateQuoteRequestStatus(req.id, 'quoted')
                                  const issueItems = req.inspection.items.filter(
                                    (i) => i.condition === 'fail' || i.condition === 'attention'
                                  )
                                  const result = await createQuote({
                                    title: `${vehicleName(req.inspection.vehicle)} - Inspection Quote`,
                                    vehicleId: req.inspection.vehicle.id,
                                    customerId: req.inspection.vehicle.customer?.id || undefined,
                                    inspectionId: req.inspection.id,
                                    status: 'draft',
                                    laborItems: issueItems.map((item) => ({
                                      description: `${item.name}${item.notes ? ` - ${item.notes}` : ''}`,
                                      hours: 0,
                                      rate: 0,
                                      total: 0,
                                    })),
                                    subtotal: 0,
                                    taxRate: 0,
                                    taxAmount: 0,
                                    discountValue: 0,
                                    discountAmount: 0,
                                    totalAmount: 0,
                                  })
                                  if (result.success && result.data) {
                                    router.push(`/quotes/${result.data.id}`)
                                  } else {
                                    toast.error(result.error || 'Failed to create quote')
                                  }
                                })
                              }}
                            >
                              {t('quoteRequests.createQuote')}
                            </Button>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6 text-muted-foreground hover:text-foreground"
                                  onClick={() => {
                                    startTransition(async () => {
                                      await updateQuoteRequestStatus(req.id, 'dismissed')
                                    })
                                  }}
                                  aria-label={t('quoteRequests.dismissAriaLabel')}
                                >
                                  <X className="h-3.5 w-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t('quoteRequests.dismissAriaLabel')}</TooltipContent>
                            </Tooltip>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </AppCard>
            ),

            // Customer Quote Responses
            quoteResponses: (
              <AppCard
                icon={FileText}
                title={t('quoteResponses.title')}
                badge={visibleQuoteResponses.length || undefined}
                description={t('quoteResponses.description')}
                contentClassName="p-0"
                footer={
                  <button
                    type="button"
                    onClick={() => router.push('/quotes')}
                    className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                  >
                    {t('viewAll')}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                }
              >
                {visibleQuoteResponses.length === 0 ? (
                  <CardEmpty icon={FileText} title={t('quoteResponses.noData')} />
                ) : (
                  <div className="divide-y">
                    {visibleQuoteResponses.map((resp) => (
                      <div
                        key={resp.id}
                        data-testid="quote-response-row"
                        className="flex items-center justify-between px-5 py-3 overflow-hidden"
                      >
                        <div
                          className="flex items-center gap-3 min-w-0 cursor-pointer hover:opacity-80"
                          {...interactiveRow(() => router.push(`/quotes/${resp.id}`))}
                        >
                          <div
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                              resp.status === 'accepted' ? 'bg-emerald-500/10' : 'bg-orange-500/10'
                            }`}
                          >
                            {resp.status === 'accepted' ? (
                              <Check className="h-4 w-4 text-emerald-500" />
                            ) : (
                              <FileText className="h-4 w-4 text-orange-500" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-sm truncate">
                              {resp.title}
                              {resp.quoteNumber && (
                                <span className="ml-1.5 text-muted-foreground font-normal">
                                  ({resp.quoteNumber})
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground truncate">
                              {resp.customer?.name && `${resp.customer.name} · `}
                              {resp.status === 'accepted'
                                ? t('quoteResponses.accepted')
                                : t('quoteResponses.changesRequested')}
                              {resp.customerMessage && ` · "${resp.customerMessage}"`}
                            </p>
                          </div>
                        </div>
                        <div className="shrink-0 ml-3 flex flex-wrap items-center gap-1.5 max-w-[50%] justify-end sm:max-w-none sm:flex-nowrap">
                          {resp.status === 'accepted' ? (
                            <Badge className="bg-emerald-500/10 text-emerald-600 border-emerald-500/20 text-[10px]">
                              {t('quoteResponses.accepted')}
                            </Badge>
                          ) : (
                            <Badge className="bg-orange-500/10 text-orange-600 border-orange-500/20 text-[10px]">
                              {t('quoteResponses.changesRequested')}
                            </Badge>
                          )}
                          {resp.status === 'accepted' &&
                            (resp.vehicleId || typedVehicleOf(resp)) && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => {
                                  // A work order needs a saved vehicle: asked
                                  // for one that is only on the quote.
                                  if (!resp.vehicleId) {
                                    setConvertingResponse(resp)
                                    return
                                  }
                                  startTransition(async () => {
                                    const result = await convertQuoteToServiceRecord(
                                      resp.id,
                                      resp.vehicleId!
                                    )
                                    if (result.success && result.data) {
                                      router.push(
                                        `/vehicles/${resp.vehicleId}/service/${result.data.id}`
                                      )
                                    } else if (result.error) {
                                      toast.error(result.error)
                                    }
                                  })
                                }}
                              >
                                <ArrowRight className="mr-1 h-3 w-3" />
                                <span className="hidden sm:inline">
                                  {t('quoteResponses.convertToWorkOrder')}
                                </span>
                                <span className="sm:hidden">{t('quoteResponses.convert')}</span>
                              </Button>
                            )}
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => router.push(`/quotes/${resp.id}`)}
                          >
                            <span className="hidden sm:inline">
                              {t('quoteResponses.viewQuote')}
                            </span>
                            <span className="sm:hidden">{t('quoteResponses.view')}</span>
                          </Button>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6 text-muted-foreground hover:text-foreground"
                                onClick={() => {
                                  setDismissedResponseIds((ids) => [...ids, resp.id])
                                  startTransition(async () => {
                                    const result = await acknowledgeQuoteResponse(resp.id)
                                    if (!result.success) {
                                      setDismissedResponseIds((ids) =>
                                        ids.filter((id) => id !== resp.id)
                                      )
                                      if (result.error) toast.error(result.error)
                                    }
                                  })
                                }}
                                aria-label={t('quoteResponses.dismissAriaLabel')}
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t('quoteResponses.dismissAriaLabel')}</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </AppCard>
            ),

            // Recent Completed table
            recentCompleted: (
              <AppCard
                icon={Check}
                title={t('recentCompleted.title')}
                className="lg:col-span-2"
                contentClassName="p-0"
                footer={
                  <button
                    type="button"
                    onClick={() => router.push('/work-orders?status=completed')}
                    className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                  >
                    {t('viewAll')}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                }
              >
                {stats.recentServices.length === 0 ? (
                  <CardEmpty icon={Check} title={t('recentCompleted.empty')} />
                ) : (
                  <>
                    {/* Card list (phones + small tablets) */}
                    <div className="space-y-2 px-3 pb-3 md:hidden">
                      {stats.recentServices.map((s) => {
                        const displayTotal = s.totalAmount > 0 ? s.totalAmount : s.cost
                        const recordHref = s.vehicle
                          ? `/vehicles/${s.vehicle.id}/service/${s.id}`
                          : `/sales/${s.id}`
                        const rowCustomer = s.customer ?? s.vehicle?.customer
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setNavigatingId(s.id)
                              router.push(recordHref)
                            }}
                            className={`w-full rounded-lg border p-2.5 text-left transition-opacity active:bg-muted/50 ${
                              navigatingId === s.id ? 'opacity-50' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
                              {stats.isAdmin && (
                                <span className="shrink-0 font-semibold">
                                  {formatCurrency(displayTotal, currencyCode)}
                                </span>
                              )}
                            </div>
                            <p className="truncate text-xs text-muted-foreground">
                              {s.vehicle && (
                                <>
                                  {s.vehicle.licensePlate && (
                                    <span className="font-mono">{s.vehicle.licensePlate} · </span>
                                  )}
                                  {vehicleName(s.vehicle)}
                                </>
                              )}
                              {rowCustomer && ` · ${rowCustomer.name}`}
                            </p>
                            <p className="mt-1 font-mono text-xs text-muted-foreground">
                              {formatDate(new Date(s.startDateTime ?? s.serviceDate))}
                            </p>
                          </button>
                        )
                      })}
                    </div>

                    <div className="hidden md:block" {...recentNav.containerProps}>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-22.5">{t('recentCompleted.date')}</TableHead>
                            <TableHead>{t('recentCompleted.vehicle')}</TableHead>
                            <TableHead className="hidden sm:table-cell">
                              {t('recentCompleted.customer')}
                            </TableHead>
                            <TableHead>{t('recentCompleted.serviceTitle')}</TableHead>
                            {stats.isAdmin && (
                              <TableHead className="w-22.5 text-right">
                                {t('recentCompleted.total')}
                              </TableHead>
                            )}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {stats.recentServices.map((s) => {
                            const displayTotal = s.totalAmount > 0 ? s.totalAmount : s.cost
                            const recordHref = s.vehicle
                              ? `/vehicles/${s.vehicle.id}/service/${s.id}`
                              : `/sales/${s.id}`
                            const rowCustomer = s.customer ?? s.vehicle?.customer
                            return (
                              <ContextMenu key={s.id} modal={false}>
                                <ContextMenuTrigger asChild>
                                  <TableRow
                                    className={`cursor-pointer transition-opacity ${navigatingId === s.id ? 'opacity-50' : ''}`}
                                    {...interactiveRow(() => {
                                      setNavigatingId(s.id)
                                      router.push(recordHref)
                                    })}
                                  >
                                    <TableCell className="font-mono text-xs">
                                      {formatDate(new Date(s.startDateTime ?? s.serviceDate))}
                                    </TableCell>
                                    <TableCell>
                                      {s.vehicle ? (
                                        <TableCellLink href={`/vehicles/${s.vehicle.id}`} block>
                                          {s.vehicle.licensePlate && (
                                            <span className="font-mono text-sm">
                                              {s.vehicle.licensePlate}
                                            </span>
                                          )}
                                          <p className="text-xs text-muted-foreground">
                                            {vehicleName(s.vehicle)}
                                          </p>
                                        </TableCellLink>
                                      ) : (
                                        <p className="text-xs text-muted-foreground">-</p>
                                      )}
                                    </TableCell>
                                    <TableCell className="hidden sm:table-cell text-muted-foreground">
                                      {rowCustomer ? (
                                        <TableCellLink href={`/customers/${rowCustomer.id}`}>
                                          {rowCustomer.name}
                                        </TableCellLink>
                                      ) : (
                                        '-'
                                      )}
                                    </TableCell>
                                    <TableCell className="font-medium">{s.title}</TableCell>
                                    {stats.isAdmin && (
                                      <TableCell className="text-right font-semibold">
                                        <span className="inline-flex items-center gap-2">
                                          {navigatingId === s.id && (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                                          )}
                                          {formatCurrency(displayTotal, currencyCode)}
                                        </span>
                                      </TableCell>
                                    )}
                                  </TableRow>
                                </ContextMenuTrigger>
                                <ContextMenuContent className="min-w-52">
                                  <ContextMenuItem
                                    onClick={() => {
                                      setNavigatingId(s.id)
                                      router.push(recordHref)
                                    }}
                                  >
                                    <ExternalLink className="mr-2 h-4 w-4" />
                                    {tcm('open')}
                                  </ContextMenuItem>
                                  {s.vehicle && (
                                    <ContextMenuItem
                                      onClick={() => router.push(`/vehicles/${s.vehicle?.id}`)}
                                    >
                                      <Car className="mr-2 h-4 w-4" />
                                      {tcm('openVehicle')}
                                    </ContextMenuItem>
                                  )}
                                  {rowCustomer && (
                                    <ContextMenuItem
                                      onClick={() => router.push(`/customers/${rowCustomer.id}`)}
                                    >
                                      <Users className="mr-2 h-4 w-4" />
                                      {tcm('openCustomer')}
                                    </ContextMenuItem>
                                  )}
                                </ContextMenuContent>
                              </ContextMenu>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </>
                )}
              </AppCard>
            ),

            // Active Jobs table
            activeJobs: (
              <AppCard
                icon={Clock}
                title={t('activeJobsTable.title')}
                badge={stats.todaysServices.length || undefined}
                className="lg:col-span-2"
                contentClassName="p-0"
                footer={
                  stats.todaysServices.length === 0 ? undefined : (
                    <button
                      type="button"
                      onClick={() => router.push('/work-orders?status=active')}
                      className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                    >
                      {t('viewAll')}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )
                }
              >
                {stats.todaysServices.length === 0 ? (
                  <CardEmpty
                    icon={ClipboardList}
                    title={t('activeJobsTable.empty')}
                    action={emptyAction(tWorkOrders('list.newWorkOrder'), '/work-orders')}
                  />
                ) : (
                  <>
                    {/* Card list (phones + small tablets) */}
                    <div className="space-y-2 px-3 pb-3 md:hidden">
                      {stats.todaysServices.map((s) => {
                        const recordHref = s.vehicle
                          ? `/vehicles/${s.vehicle.id}/service/${s.id}`
                          : `/sales/${s.id}`
                        const rowCustomer = s.customer ?? s.vehicle?.customer
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setNavigatingId(s.id)
                              router.push(recordHref)
                            }}
                            className={`w-full rounded-lg border p-2.5 text-left transition-opacity active:bg-muted/50 ${
                              navigatingId === s.id ? 'opacity-50' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
                              <StatusBadge kind="workOrder" status={s.status} className="shrink-0">
                                {serviceLabel.status(s.status)}
                              </StatusBadge>
                            </div>
                            <p className="truncate text-xs text-muted-foreground">
                              {s.vehicle && (
                                <>
                                  {s.vehicle.licensePlate && (
                                    <span className="font-mono">{s.vehicle.licensePlate} · </span>
                                  )}
                                  {vehicleName(s.vehicle)}
                                </>
                              )}
                              {rowCustomer && ` · ${rowCustomer.name}`}
                              {s.techName && ` · ${s.techName}`}
                            </p>
                          </button>
                        )
                      })}
                    </div>

                    <div className="hidden md:block" {...activeNav.containerProps}>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t('activeJobsTable.vehicle')}</TableHead>
                            <TableHead className="hidden sm:table-cell">
                              {t('activeJobsTable.customer')}
                            </TableHead>
                            <TableHead>{t('activeJobsTable.serviceTitle')}</TableHead>
                            <TableHead className="w-27.5">{t('activeJobsTable.status')}</TableHead>
                            <TableHead className="hidden md:table-cell">
                              {t('activeJobsTable.tech')}
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {stats.todaysServices.map((s) => {
                            const recordHref = s.vehicle
                              ? `/vehicles/${s.vehicle.id}/service/${s.id}`
                              : `/sales/${s.id}`
                            const rowCustomer = s.customer ?? s.vehicle?.customer
                            return (
                              <ContextMenu key={s.id} modal={false}>
                                <ContextMenuTrigger asChild>
                                  <TableRow
                                    className={`cursor-pointer transition-opacity ${navigatingId === s.id ? 'opacity-50' : ''}`}
                                    {...interactiveRow(() => {
                                      setNavigatingId(s.id)
                                      router.push(recordHref)
                                    })}
                                  >
                                    <TableCell>
                                      {s.vehicle ? (
                                        <TableCellLink href={`/vehicles/${s.vehicle.id}`} block>
                                          {s.vehicle.licensePlate && (
                                            <span className="font-mono text-sm font-medium">
                                              {s.vehicle.licensePlate}
                                            </span>
                                          )}
                                          <p className="text-xs text-muted-foreground">
                                            {vehicleName(s.vehicle)}
                                          </p>
                                        </TableCellLink>
                                      ) : (
                                        <p className="text-xs text-muted-foreground">-</p>
                                      )}
                                    </TableCell>
                                    <TableCell className="hidden sm:table-cell text-muted-foreground">
                                      {rowCustomer ? (
                                        <TableCellLink href={`/customers/${rowCustomer.id}`}>
                                          {rowCustomer.name}
                                        </TableCellLink>
                                      ) : (
                                        '-'
                                      )}
                                    </TableCell>
                                    <TableCell className="font-medium">{s.title}</TableCell>
                                    <TableCell>
                                      <span className="inline-flex items-center gap-2">
                                        {navigatingId === s.id && (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                                        )}
                                        <StatusBadge kind="workOrder" status={s.status}>
                                          {serviceLabel.status(s.status)}
                                        </StatusBadge>
                                      </span>
                                    </TableCell>
                                    <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                                      {s.techName || '-'}
                                    </TableCell>
                                  </TableRow>
                                </ContextMenuTrigger>
                                <ContextMenuContent className="min-w-52">
                                  <ContextMenuItem
                                    onClick={() => {
                                      setNavigatingId(s.id)
                                      router.push(recordHref)
                                    }}
                                  >
                                    <ExternalLink className="mr-2 h-4 w-4" />
                                    {tcm('open')}
                                  </ContextMenuItem>
                                  {s.vehicle && (
                                    <ContextMenuItem
                                      onClick={() => router.push(`/vehicles/${s.vehicle?.id}`)}
                                    >
                                      <Car className="mr-2 h-4 w-4" />
                                      {tcm('openVehicle')}
                                    </ContextMenuItem>
                                  )}
                                  {rowCustomer && (
                                    <ContextMenuItem
                                      onClick={() => router.push(`/customers/${rowCustomer.id}`)}
                                    >
                                      <Users className="mr-2 h-4 w-4" />
                                      {tcm('openCustomer')}
                                    </ContextMenuItem>
                                  )}
                                </ContextMenuContent>
                              </ContextMenu>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </>
                )}
              </AppCard>
            ),
            // Recent Activity (Audit Logs)
            recentActivity: (
              <AppCard
                icon={ClipboardList}
                title={t('recentActivity')}
                contentClassName="p-0"
                footer={
                  <button
                    type="button"
                    onClick={() => router.push('/audit-log')}
                    className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                  >
                    {t('viewAll')}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                }
              >
                {recentAuditLogs.length === 0 ? (
                  <CardEmpty icon={Clock} title={t('noRecentActivity')} />
                ) : (
                  <div className="divide-y">
                    {recentAuditLogs.slice(0, 5).map((log) => {
                      const userLabel = log.user?.name ?? log.user?.email ?? t('unknownUser')
                      const meta =
                        (log as unknown as { metadata?: Record<string, unknown> }).metadata || {}
                      const vehicleDisplay =
                        typeof meta['vehicleDisplay'] === 'string'
                          ? (meta['vehicleDisplay'] as string)
                          : undefined
                      const quoteNumber =
                        typeof meta['quoteNumber'] === 'string'
                          ? (meta['quoteNumber'] as string)
                          : undefined
                      // replaceAll, not replace: an action like
                      // "scheduled_message.send_now" has more than one separator.
                      const actionKey = `actions.${log.action.replaceAll('.', '_')}`
                      // has(), not try/catch: next-intl reports a missing message
                      // and returns a placeholder rather than throwing, so a catch
                      // never runs and the raw key reaches the screen.
                      const friendlyAction = tAudit.has(actionKey) ? tAudit(actionKey) : log.action
                      // Only a name a person knows the record by. The record's
                      // id meant nothing to anyone ("— cmwuyxad"), and the
                      // line under it already names the record by its number.
                      const entityLabel = vehicleDisplay ?? quoteNumber
                      const row = (
                        <>
                          <div className="min-w-0">
                            <p className="truncate">
                              <span className="font-medium">{userLabel}</span> {friendlyAction}
                              {entityLabel ? (
                                <>
                                  {' '}
                                  — <span className="text-muted-foreground">{entityLabel}</span>
                                </>
                              ) : null}
                            </p>
                            {log.message && (
                              <p className="text-xs text-muted-foreground truncate">
                                {log.message}
                              </p>
                            )}
                          </div>
                          <div className="shrink-0 ml-3 text-xs text-muted-foreground">
                            {formatDate(new Date(log.timestamp))}
                          </div>
                        </>
                      )
                      const rowClass = 'px-5 py-3 text-sm flex items-center justify-between'
                      // A row about a record that is still there opens it.
                      return log.href ? (
                        <Link
                          key={log.id}
                          href={log.href}
                          className={`${rowClass} transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none`}
                        >
                          {row}
                        </Link>
                      ) : (
                        <div key={log.id} className={rowClass}>
                          {row}
                        </div>
                      )
                    })}
                  </div>
                )}
              </AppCard>
            ),
            // Recent Observations
            recentObservations: (
              <AppCard
                icon={Eye}
                title={t('recentObservations')}
                badge={recentObservations.length || undefined}
                contentClassName="p-0"
                footer={
                  <button
                    type="button"
                    onClick={() => router.push('/observations')}
                    className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                  >
                    {t('viewAll')}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                }
              >
                {recentObservations.length === 0 ? (
                  <CardEmpty icon={Eye} title={t('noRecentObservations')} />
                ) : (
                  <>
                    {/* Card list (phones + small tablets) */}
                    <div className="space-y-2 px-3 pb-3 md:hidden">
                      {recentObservations.map((obs) => (
                        <button
                          key={obs.id}
                          type="button"
                          onClick={() => router.push(`/vehicles/${obs.vehicle.id}?tab=findings`)}
                          className="w-full rounded-lg border p-2.5 text-left active:bg-muted/50"
                        >
                          <p className="text-xs font-medium">{obs.description}</p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <Badge
                              variant="outline"
                              className={`shrink-0 px-1.5 py-0 text-[10px] ${observationSeverityColors[obs.severity] || ''}`}
                            >
                              {severityLabel(obs.severity)}
                            </Badge>
                            <span className="min-w-0 max-w-full truncate font-mono text-[11px] text-muted-foreground">
                              {obs.vehicle.licensePlate ?? `${vehicleName(obs.vehicle)}`}
                            </span>
                            <span className="shrink-0 text-[11px] text-muted-foreground">
                              {formatRelativeTime(obs.createdAt)}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>

                    <div className="hidden md:block" {...obsNav.containerProps}>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="h-8 w-20">{t('observations.severity')}</TableHead>
                            <TableHead className="h-8 w-24">{t('observations.vehicle')}</TableHead>
                            <TableHead className="h-8">{t('observations.description')}</TableHead>
                            <TableHead className="h-8 w-16 text-right">
                              {t('observations.when')}
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {recentObservations.map((obs) => {
                            const vehicleLabel =
                              obs.vehicle.licensePlate ?? `${vehicleName(obs.vehicle)}`
                            return (
                              <ContextMenu key={obs.id} modal={false}>
                                <ContextMenuTrigger asChild>
                                  <TableRow
                                    className="cursor-pointer"
                                    {...interactiveRow(() =>
                                      router.push(`/vehicles/${obs.vehicle.id}?tab=findings`)
                                    )}
                                  >
                                    <TableCell className="py-1.5">
                                      <Badge
                                        variant="outline"
                                        className={`text-[10px] px-1.5 py-0 ${observationSeverityColors[obs.severity] || ''}`}
                                      >
                                        {severityLabel(obs.severity)}
                                      </Badge>
                                    </TableCell>
                                    <TableCell className="py-1.5 font-mono text-xs text-muted-foreground truncate">
                                      <TableCellLink href={`/vehicles/${obs.vehicle.id}`}>
                                        {vehicleLabel}
                                      </TableCellLink>
                                    </TableCell>
                                    <TableCell className="py-1.5 text-xs font-medium truncate max-w-0">
                                      {obs.description}
                                    </TableCell>
                                    <TableCell className="py-1.5 text-right text-[11px] text-muted-foreground whitespace-nowrap">
                                      {formatRelativeTime(obs.createdAt)}
                                    </TableCell>
                                  </TableRow>
                                </ContextMenuTrigger>
                                <ContextMenuContent className="min-w-52">
                                  <ContextMenuItem
                                    onClick={() =>
                                      router.push(`/vehicles/${obs.vehicle.id}?tab=findings`)
                                    }
                                  >
                                    <ExternalLink className="mr-2 h-4 w-4" />
                                    {tcm('open')}
                                  </ContextMenuItem>
                                  <ContextMenuItem
                                    onClick={() => router.push(`/vehicles/${obs.vehicle.id}`)}
                                  >
                                    <Car className="mr-2 h-4 w-4" />
                                    {tcm('openVehicle')}
                                  </ContextMenuItem>
                                </ContextMenuContent>
                              </ContextMenu>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </>
                )}
              </AppCard>
            ),

            // Tire hotel: only present when the module is on, so a shop without
            // it never sees an empty card. Three numbers a shop acts on — room
            // to say yes, work queued, money earned but not yet invoiced.
            inspectionsDue: inspectionsDue ? (
              <AppCard
                icon={ClipboardCheck}
                title={t('inspectionsDue.title')}
                badge={inspectionsDue.overdue || undefined}
                contentClassName="p-0"
                footer={
                  <div className="flex w-full items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => router.push('/vehicles?due=90')}
                      className="flex items-center gap-1 font-medium transition-colors hover:text-foreground"
                    >
                      {t('inspectionsDue.viewAll')}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => router.push('/vehicles/inspection-reminders?due=90')}
                      className="font-medium text-primary transition-colors hover:underline"
                    >
                      {t('inspectionsDue.remind')}
                    </button>
                  </div>
                }
              >
                <div className="grid grid-cols-3 divide-x border-b text-center">
                  <button
                    type="button"
                    onClick={() => router.push('/vehicles?due=overdue')}
                    className="px-3 py-3 transition-colors hover:bg-muted/60"
                  >
                    <p
                      className={`text-lg font-semibold tabular-nums ${inspectionsDue.overdue > 0 ? 'text-destructive' : ''}`}
                    >
                      {inspectionsDue.overdue}
                    </p>
                    <p className="text-xs text-muted-foreground">{t('inspectionsDue.overdue')}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => router.push('/vehicles?due=30')}
                    className="px-3 py-3 transition-colors hover:bg-muted/60"
                  >
                    <p className="text-lg font-semibold tabular-nums">
                      {inspectionsDue.dueWithin30}
                    </p>
                    <p className="text-xs text-muted-foreground">{t('inspectionsDue.within30')}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => router.push('/vehicles?due=90')}
                    className="px-3 py-3 transition-colors hover:bg-muted/60"
                  >
                    <p className="text-lg font-semibold tabular-nums">
                      {inspectionsDue.dueWithin90}
                    </p>
                    <p className="text-xs text-muted-foreground">{t('inspectionsDue.within90')}</p>
                  </button>
                </div>
                {inspectionsDue.items.length === 0 ? (
                  <CardEmpty icon={ClipboardCheck} title={t('inspectionsDue.noData')} />
                ) : (
                  <div className="divide-y">
                    {inspectionsDue.items.map((item) => {
                      const due = new Date(item.dueAt)
                      const isOverdue = due.getTime() < Date.now()
                      const isSoon = !isOverdue && due.getTime() - Date.now() < 30 * 86_400_000
                      return (
                        <div
                          key={item.vehicleId}
                          className="flex items-center justify-between px-5 py-2.5 cursor-pointer hover:bg-muted/50 transition-colors"
                          {...interactiveRow(() => router.push(`/vehicles/${item.vehicleId}`))}
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-sm truncate">
                              {item.label}
                              {item.licensePlate && (
                                <span className="ml-2 font-mono text-xs text-muted-foreground">
                                  {item.licensePlate}
                                </span>
                              )}
                            </p>
                            {item.customerName && (
                              <p className="text-xs text-muted-foreground truncate">
                                {item.customerName}
                              </p>
                            )}
                          </div>
                          <div className="shrink-0 ml-3">
                            {isOverdue ? (
                              <Badge variant="destructive" className="text-[10px]">
                                {t('inspectionsDue.overdueSince', { date: formatDate(due) })}
                              </Badge>
                            ) : isSoon ? (
                              <Badge className="bg-amber-500/15 text-amber-600 border-amber-500/20 text-[10px]">
                                {formatDate(due)}
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                {formatDate(due)}
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </AppCard>
            ) : null,
            tireHotel: tireHotelSummary ? (
              <AppCard
                icon={Disc3}
                title={t('tireHotel.title')}
                contentClassName="space-y-3"
                footer={
                  <button
                    type="button"
                    onClick={() => router.push('/tire-hotel')}
                    className="flex w-full items-center justify-between font-medium transition-colors hover:text-foreground"
                  >
                    <span>{t('tireHotel.viewAll')}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                }
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm text-muted-foreground">
                    {t('tireHotel.stored', { count: tireHotelSummary.storedSets })}
                  </span>
                  <span className="text-sm font-medium tabular-nums">
                    {t('tireHotel.capacity', {
                      used: tireHotelSummary.used,
                      capacity: tireHotelSummary.capacity,
                    })}
                  </span>
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={
                      tireHotelSummary.capacity > 0 &&
                      tireHotelSummary.used / tireHotelSummary.capacity >= 0.9
                        ? 'h-full bg-amber-500'
                        : 'h-full bg-emerald-500'
                    }
                    style={{
                      width: `${
                        tireHotelSummary.capacity > 0
                          ? Math.min(100, (tireHotelSummary.used / tireHotelSummary.capacity) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {t('tireHotel.roomLeft', { count: tireHotelSummary.free })}
                </p>

                {/* Outstanding prep is the one number the tire department
                    acts on from here. */}
                <button
                  type="button"
                  onClick={() => router.push('/tire-hotel?status=needs_prep')}
                  className="w-full rounded-lg border p-2.5 text-left transition-colors hover:bg-muted/60"
                >
                  <p className="text-lg font-semibold tabular-nums">{tireHotelSummary.needsPrep}</p>
                  <p className="text-xs text-muted-foreground">{t('tireHotel.needsPrep')}</p>
                </button>
              </AppCard>
            ) : null,
          }
          for (const w of widgets) {
            cardNodes[customCardId(w.id)] = (
              <CustomTableCard
                widget={w}
                editing={editing}
                onEdit={() => {
                  setEditingWidget(w)
                  setCardDialogOpen(true)
                }}
                onDelete={() => handleDeleteWidget(w)}
              />
            )
          }
          return (
            <DashboardGrid
              cards={layout.cards}
              visibleIds={visibleIds}
              editing={editing}
              onCardsCommit={commitCards}
              cardNodes={cardNodes}
              collapsedIds={emptyCardIds}
            />
          )
        })()}
        <CustomCardDialog
          open={cardDialogOpen}
          onOpenChange={setCardDialogOpen}
          widget={editingWidget}
          onSaved={handleWidgetSaved}
        />
        {convertingResponse && convertingVehicle && (
          <ConvertTypedQuoteDialog
            open
            onOpenChange={(open) => {
              if (!open) setConvertingResponse(null)
            }}
            quoteId={convertingResponse.id}
            vehicle={convertingVehicle}
            customer={
              convertingResponse.customerId && convertingResponse.customer
                ? { id: convertingResponse.customerId, name: convertingResponse.customer.name }
                : null
            }
            currencyCode={currencyCode}
            distanceUnit={distUnit}
          />
        )}
      </div>
    </TooltipProvider>
  )
}
