'use client'

import { canReachCustomer } from '@/features/messaging/Lib/canReachCustomer'
import { DEFAULT_CURRENCY_CODE } from '@/lib/currencies'
import { useRememberedSort } from '@/hooks/use-remembered-sort'
import { LIST_STATUS_TABS, type ListStatus, rememberListStatus } from '@/lib/list-status-preference'
import { interactiveRow } from '@/lib/interactive-row'
import { useTableKeyboardNav } from '@/hooks/use-table-keyboard-nav'
import { useDebouncedSearch } from '@/hooks/use-debounced-search'

import { useState, useCallback, useEffect, useTransition } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { useFormatDate } from '@/lib/use-format-date'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { type ServerBatch, useInfiniteRows } from '@/components/infinite-list/use-infinite-rows'
import {
  InfiniteListCount,
  InfiniteListFooter,
  InfiniteTableFooter,
} from '@/components/infinite-list/infinite-list-footer'
import { getWorkOrderRows } from '@/features/vehicles/Actions/getWorkOrderRows'
import type { Cursor } from '@/lib/keyset'
import { TableContextMenuHint } from '@/components/table-context-menu-hint'
import { TableCellLink } from '@/components/table-cell-link'
import { CustomStatusChip, StatusBadge } from '@/components/status-badge'
import { isPromiseOverdue } from '@/features/vehicles/Lib/promise'
import { useListColumns } from '@/hooks/use-list-columns'
import { WORK_ORDER_COLUMNS, type WorkOrderColumn } from '@/lib/list-columns'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { updateServiceStatus } from '@/features/vehicles/Actions/serviceActions'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarClock,
  Car,
  SlidersHorizontal,
  ExternalLink,
  Loader2,
  Plus,
  Search,
  User,
  ClipboardList,
} from 'lucide-react'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { VehiclePickerDialog } from '@/components/vehicle-picker-dialog'
import { NotifyCustomerDialog } from '@/components/notify-customer-dialog'
import { useTranslations } from 'next-intl'
import { getSmsTemplates } from '@/features/sms/Actions/smsActions'
import {
  interpolateSmsTemplate,
  SMS_TEMPLATE_DEFAULTS,
  STATUS_SMS_TEMPLATE_KEYS,
} from '@/lib/sms-templates'
import { ListEmpty } from '@/components/list-empty'
import { useServiceLabels } from '@/features/vehicles/Lib/useServiceLabels'
import { vehicleName } from '@/lib/vehicle-name'

interface WorkOrder {
  id: string
  title: string
  type: string
  status: string
  /** One of the workshop's own statuses, under the stage `status` names. */
  customStatus?: { name: string; color: string } | null
  totalAmount: number
  cost: number
  serviceDate: Date
  startDateTime: Date | null
  /** When the customer was told the vehicle would be ready. */
  promisedAt: Date | null
  /** When the job was last saved. */
  updatedAt: Date
  techName: string | null
  invoiceNumber: string | null
  /** The customer's reference / PO; null unless the workshop uses the field. */
  customerReference?: string | null
  customer: { id: string; name: string; email: string | null; phone: string | null } | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
    customer: { id: string; name: string; email: string | null; phone: string | null } | null
  } | null
}

/** One batch of the list; the first also carries the total and the tab counts. */
interface WorkOrderBatch {
  rows: WorkOrder[]
  nextCursor: Cursor | null
  total?: number
  statusCounts?: Record<string, number>
}

const statusTabKeys = LIST_STATUS_TABS.workOrders

const statusTabI18nMap: Record<ListStatus<'workOrders'>, string> = {
  all: 'all',
  active: 'active',
  pending: 'pending',
  'in-progress': 'inProgress',
  'waiting-parts': 'waitingParts',
  completed: 'completed',
}

const statusTransitions: Record<string, { actionKey: string; target: string }[]> = {
  pending: [{ actionKey: 'startWork', target: 'in-progress' }],
  'in-progress': [
    { actionKey: 'waitingParts', target: 'waiting-parts' },
    { actionKey: 'complete', target: 'completed' },
  ],
  'waiting-parts': [
    { actionKey: 'resumeWork', target: 'in-progress' },
    { actionKey: 'complete', target: 'completed' },
  ],
  completed: [{ actionKey: 'reopen', target: 'pending' }],
}

export function WorkOrdersClient({
  data,
  listScope = '',
  currencyCode = DEFAULT_CURRENCY_CODE,
  search,
  statusFilter,
  dueFilter = '',
  columns: initialColumns,
  sortBy,
  sortOrder,
  smsEnabled = false,
  emailEnabled = false,
}: {
  /** The first batch, rendered on the server. */
  data: ServerBatch<WorkOrderBatch>
  /** The workshop, so one workshop's cached rows never show in another's. */
  listScope?: string
  currencyCode?: string
  search: string
  statusFilter: string
  /** 'today' while the list is showing only what is due today. */
  dueFilter?: string
  /** Optional columns this browser keeps on; see lib/list-columns.ts. */
  columns: string[]
  sortBy: string
  sortOrder: 'asc' | 'desc'
  smsEnabled?: boolean
  emailEnabled?: boolean
}) {
  const formatCurrency = useFormatCurrency()
  const router = useRouter()
  const { formatDate, formatDateTime, formatTime } = useFormatDate()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [isPending, startTransition] = useTransition()
  const tableNav = useTableKeyboardNav()
  useRememberedSort('workOrders')
  const { shows, toggle } = useListColumns('workOrders', initialColumns)
  const dueToday = dueFilter === 'today'
  /**
   * The promise in the little space the table can spare: the time alone when
   * it falls on the day the row already shows, which is the usual case, and
   * the date otherwise. Always the workshop's own date and time format, never
   * one of this page's choosing, and the full moment sits on the tooltip.
   */
  const promisedLabel = (r: WorkOrder) => {
    if (!r.promisedAt) return ''
    const promised = new Date(r.promisedAt)
    const shown = new Date(r.startDateTime ?? r.serviceDate)
    return formatDate(promised) === formatDate(shown) ? formatTime(promised) : formatDate(promised)
  }
  // Filtering by the promise and then hiding it would answer the question
  // without showing the answer, so the column comes along while it is on.
  const showsPromised = shows('promised') || dueToday
  /**
   * When the job was last changed: the time alone for a change made today,
   * the date otherwise, in the workshop's own format. The full moment sits on
   * the tooltip.
   */
  const updatedLabel = (r: WorkOrder) => {
    const updated = new Date(r.updatedAt)
    return formatDate(updated) === formatDate(new Date())
      ? formatTime(updated)
      : formatDate(updated)
  }
  const visibleColumns = [
    shows('invoice'),
    shows('customer'),
    showsPromised,
    shows('updated'),
    shows('tech'),
  ].filter(Boolean).length
  const t = useTranslations('workOrders.list')
  const tc = useTranslations('common')
  const serviceLabel = useServiceLabels()
  const [navigatingId, setNavigatingId] = useState<string | null>(null)
  const [showPicker, setShowPicker] = useState(false)
  const [showNotifyDialog, setShowNotifyDialog] = useState(false)
  const [notifyCustomer, setNotifyCustomer] = useState<{
    id: string
    name: string
    email: string | null
    phone: string | null
  } | null>(null)
  const [notifyVehicle, setNotifyVehicle] = useState<WorkOrder['vehicle']>(null)
  const [notifyMessage, setNotifyMessage] = useState('')
  const [notifySubject, setNotifySubject] = useState('')

  // The same filters the page's first batch was read with, so every batch
  // after it continues that list.
  const filters = {
    search: search || undefined,
    status: statusFilter || undefined,
    sortBy: sortBy || undefined,
    sortOrder,
    due: dueFilter || undefined,
  }
  const list = useInfiniteRows<WorkOrder, Cursor, WorkOrderBatch>({
    queryKey: ['work-orders', listScope, filters],
    initial: data,
    fetchPage: (cursor) => getWorkOrderRows({ ...filters, cursor }),
  })
  const records = list.rows
  const statusCounts = list.firstPage.statusCounts ?? {}

  const navigate = useCallback(
    (params: Record<string, string | number | undefined>) => {
      const newParams = new URLSearchParams(searchParams.toString())
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === '') {
          newParams.delete(key)
        } else {
          newParams.set(key, String(value))
        }
      }
      if (!('page' in params)) {
        newParams.delete('page')
      }
      startTransition(() => {
        router.push(`${pathname}?${newParams.toString()}`)
      })
    },
    [router, pathname, searchParams]
  )

  // The sidebar's "New work order" lands here with ?new=1. Open the picker
  // and drop the flag from the address, so a reload or a back-step does not
  // open it again.
  useEffect(() => {
    if (searchParams.get('new') !== '1') return
    setShowPicker(true)
    const rest = new URLSearchParams(searchParams.toString())
    rest.delete('new')
    const query = rest.toString()
    router.replace(query ? `${pathname}?${query}` : pathname)
  }, [searchParams, pathname, router])

  const handleSort = useCallback(
    (column: string) => {
      // "Last changed" is asked newest first: its first click sorts that way,
      // the second turns it round. Every other column starts ascending.
      const first = column === 'updatedAt' ? 'desc' : 'asc'
      const second = first === 'asc' ? 'desc' : 'asc'
      const newOrder = sortBy === column && sortOrder === first ? second : first
      navigate({ sortBy: column, sortOrder: newOrder })
    },
    [navigate, sortBy, sortOrder]
  )

  const SortIcon = ({ column }: { column: string }) => {
    if (sortBy !== column) return <ArrowUpDown className="ml-1 h-3 w-3 opacity-50" />
    return sortOrder === 'asc' ? (
      <ArrowUp className="ml-1 h-3 w-3" />
    ) : (
      <ArrowDown className="ml-1 h-3 w-3" />
    )
  }

  // Live search: filters as you type, no Enter required. Submitting the
  // form (Enter) commits immediately, bypassing the debounce.
  const {
    value: searchInput,
    setValue: setSearchInput,
    commitNow: handleSearch,
  } = useDebouncedSearch(search, (term) => navigate({ search: term }))

  const handleStatusChange = async (workOrder: WorkOrder, newStatus: string) => {
    // An action that cannot reach the server throws instead of answering.
    const result = await updateServiceStatus(workOrder.id, newStatus).catch(() => null)
    if (!result?.success) {
      // Refused (a required meter reading missing, named in the message) or
      // failed: the row keeps its status, and nobody is offered a message.
      toast.error(result?.error || tc('errors.unexpected'))
      return
    }
    toast.success(t('statusUpdated'))
    router.refresh()

    const templateKey = STATUS_SMS_TEMPLATE_KEYS[newStatus]
    const notifyTarget = workOrder.customer ?? workOrder.vehicle?.customer
    if (notifyTarget && templateKey && canReachCustomer(notifyTarget)) {
      const tplResult = await getSmsTemplates()
      const tplData = tplResult.success && tplResult.data ? tplResult.data : null
      const tpl = tplData?.templates[templateKey] || SMS_TEMPLATE_DEFAULTS[templateKey] || ''
      const vehicle = workOrder.vehicle ? `${vehicleName(workOrder.vehicle)}` : workOrder.title
      const message = interpolateSmsTemplate(tpl, {
        customer_name: notifyTarget.name,
        vehicle,
        company_name: tplData?.companyName || '',
        current_user: tplData?.currentUser || '',
      })
      setNotifyCustomer(notifyTarget)
      setNotifyVehicle(workOrder.vehicle)
      setNotifyMessage(message)
      // The customer reads the subject too: the workshop's language, and the
      // status by name rather than as stored.
      setNotifySubject(
        tplData?.notify.statusChangeSubjects[newStatus] ??
          t('emailSubject', { status: serviceLabel.status(newStatus) })
      )
      setShowNotifyDialog(true)
    }
  }

  // What the list is narrowed to, said when nothing is left: the tab is
  // remembered for a year, and a finished job is not under "Active".
  const narrowedTo = [
    statusFilter && statusFilter !== 'all'
      ? statusFilter in statusTabI18nMap
        ? t(`statusTabs.${statusTabI18nMap[statusFilter as ListStatus<'workOrders'>]}`)
        : serviceLabel.status(statusFilter)
      : null,
    dueToday ? t('dueToday') : null,
  ].filter(Boolean)

  const emptyState = (bare: boolean) =>
    narrowedTo.length > 0 ? (
      <ListEmpty
        bare={bare}
        icon={ClipboardList}
        title={t(search ? 'emptySearchUnder' : 'emptyUnder', { tab: narrowedTo.join(', ') })}
        action={
          <Button
            variant="outline"
            onClick={() => navigate({ status: 'all', due: undefined })}
            className="w-full sm:w-auto"
          >
            {t(search ? 'searchAll' : 'showAll')}
          </Button>
        }
      />
    ) : search ? (
      <p className="p-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
    ) : (
      <ListEmpty
        bare={bare}
        icon={ClipboardList}
        title={t('empty')}
        action={
          <Button onClick={() => setShowPicker(true)} className="w-full sm:w-auto">
            <Plus className="mr-1 h-4 w-4" />
            {t('newWorkOrder')}
          </Button>
        }
      />
    )

  return (
    <div className="@container flex min-h-0 flex-1 flex-col gap-4">
      {/* Status tabs: one scrollable row on phones, wrapped above sm. */}
      <div className="-mx-1 flex shrink-0 gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
        {statusTabKeys.map((key) => {
          const isActive = statusFilter === key
          const count = key === 'all' || key === 'active' ? undefined : statusCounts[key] || 0
          return (
            <Button
              key={key}
              variant={isActive ? 'default' : 'outline'}
              size="sm"
              className="h-9 shrink-0 sm:h-8"
              aria-pressed={isActive}
              onClick={() => {
                rememberListStatus('workOrders', key)
                navigate({ status: key })
              }}
            >
              {t(`statusTabs.${statusTabI18nMap[key]}`)}
              {count !== undefined && (
                <Badge variant="secondary" className="ml-1.5 h-5 min-w-5 px-1 text-xs">
                  {count}
                </Badge>
              )}
            </Button>
          )
        })}

        {/* What the workshop owes a customer by tonight, late ones included.
            Its own filter rather than a status: a job can be promised for
            today at any stage of the work. */}
        <Button
          variant={dueToday ? 'default' : 'outline'}
          size="sm"
          className="h-9 shrink-0 sm:h-8"
          onClick={() => navigate({ due: dueToday ? undefined : 'today' })}
        >
          <CalendarClock className="mr-1.5 h-3.5 w-3.5" />
          {t('dueToday')}
        </Button>
      </div>

      {/* Toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex flex-1 items-center gap-2">
          <form onSubmit={handleSearch} className="relative flex-1 sm:max-w-sm">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchPlaceholder')}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="h-9 pl-9"
              {...tableNav.searchInputProps}
            />
          </form>
          {isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          <InfiniteListCount shown={records.length} total={list.total} />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="hidden h-9 shrink-0 @2xl:inline-flex md:h-8"
              aria-label={t('columns.label')}
            >
              <SlidersHorizontal className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5" />
              <span className="hidden sm:inline">{t('columns.label')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuLabel>{t('columns.label')}</DropdownMenuLabel>
            {(Object.keys(WORK_ORDER_COLUMNS) as WorkOrderColumn[]).map((column) => (
              <DropdownMenuCheckboxItem
                key={column}
                checked={shows(column)}
                // A filter by the promise turns the column on for as long as
                // it lasts, without rewriting what this browser keeps.
                disabled={column === 'promised' && dueToday}
                onCheckedChange={(on) => toggle(column, on)}
                onSelect={(event) => event.preventDefault()}
              >
                {t(`table.${column}`)}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="sm"
          onClick={() => setShowPicker(true)}
          aria-label={t('newWorkOrder')}
          title={t('newWorkOrder')}
          className="h-9 w-9 shrink-0 p-0 sm:w-auto sm:px-3 md:h-8"
        >
          <Plus className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5" />
          <span className="hidden sm:inline">{t('newWorkOrder')}</span>
        </Button>
      </div>

      {/* Card list (phones, and a tablet with the menu open) - only this
          scrolls. By the room there is rather than the screen: beside the menu
          a tablet's table had its columns running over each other. */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto @2xl:hidden">
        {records.length === 0
          ? emptyState(false)
          : records.map((r) => {
              const displayTotal = r.totalAmount > 0 ? r.totalAmount : r.cost
              const recordHref = r.vehicle
                ? `/vehicles/${r.vehicle.id}/service/${r.id}`
                : `/sales/${r.id}`
              const rowCustomer = r.customer ?? r.vehicle?.customer
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setNavigatingId(r.id)
                    router.push(recordHref)
                  }}
                  className={`w-full rounded-lg border bg-card p-3 text-left transition-opacity active:bg-muted/50 ${
                    navigatingId === r.id ? 'opacity-50' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 flex-1 truncate font-medium">{r.title}</span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold">
                      {navigatingId === r.id && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                      )}
                      {formatCurrency(displayTotal, currencyCode)}
                    </span>
                  </div>
                  {r.vehicle && (
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                      {r.vehicle.licensePlate && (
                        <span className="font-mono font-medium text-foreground">
                          {r.vehicle.licensePlate}{' '}
                        </span>
                      )}
                      {vehicleName(r.vehicle)}
                    </p>
                  )}
                  {rowCustomer && (
                    <p className="truncate text-xs text-muted-foreground">{rowCustomer.name}</p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                    <StatusBadge kind="workOrder" status={r.status}>
                      {serviceLabel.status(r.status)}
                    </StatusBadge>
                    {r.customStatus && <CustomStatusChip status={r.customStatus} />}
                    <span className="font-mono">
                      {formatDate(new Date(r.startDateTime ?? r.serviceDate))}
                    </span>
                    {r.invoiceNumber && <span className="font-mono">{r.invoiceNumber}</span>}
                    {r.customerReference && (
                      <span className="max-w-full truncate font-mono" data-testid="row-reference">
                        {r.customerReference}
                      </span>
                    )}
                    {r.techName && <span className="truncate">{r.techName}</span>}
                    {/* On a phone there is no room for every promise, so only
                        a broken one earns a line. */}
                    {isPromiseOverdue(r.promisedAt, r.status) && r.promisedAt && (
                      <span
                        suppressHydrationWarning
                        className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300"
                      >
                        <CalendarClock className="h-3 w-3" aria-hidden="true" />
                        {t('table.promisedOverdue', { date: promisedLabel(r) })}
                      </span>
                    )}
                  </div>
                </button>
              )
            })}
        {records.length > 0 && <InfiniteListFooter state={list} />}
      </div>

      {/* Table (from 42rem of room) - only the rows scroll */}
      <div
        className="@container hidden min-h-0 flex-1 flex-col overflow-hidden rounded-lg border @2xl:flex"
        {...tableNav.containerProps}
      >
        <TableContextMenuHint />
        {/* Low-priority columns drop out at sm/md/lg; the min-width stops what
            is left from being squeezed to a few characters, scrolling the
            table sideways instead (the Table wrapper handles the overflow) */}
        <Table containerClassName="min-h-0 flex-1" className="min-w-[36rem] table-fixed">
          <TableHeader sticky>
            <TableRow>
              {shows('invoice') && (
                <TableHead className="hidden sm:table-cell w-[96px]">
                  <button
                    type="button"
                    className="flex items-center hover:text-foreground"
                    onClick={() => handleSort('invoiceNumber')}
                  >
                    {t('table.invoice')}
                    <SortIcon column="invoiceNumber" />
                  </button>
                </TableHead>
              )}
              {/* The title takes what the others leave. The customer gets a
                  column once the table is about 900px wide (until then it is
                  the title's second line), the technician at about 1000px. */}
              <TableHead className="w-[16%]">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('vehicle')}
                >
                  {t('table.vehicle')}
                  <SortIcon column="vehicle" />
                </button>
              </TableHead>
              {shows('customer') && (
                <TableHead className="hidden w-[20%] @4xl:table-cell">
                  <button
                    type="button"
                    className="flex items-center hover:text-foreground"
                    onClick={() => handleSort('customer')}
                  >
                    {t('table.customer')}
                    <SortIcon column="customer" />
                  </button>
                </TableHead>
              )}
              <TableHead>
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('title')}
                >
                  {t('table.title')}
                  <SortIcon column="title" />
                </button>
              </TableHead>
              <TableHead className="w-[110px]">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('status')}
                >
                  {t('table.status')}
                  <SortIcon column="status" />
                </button>
              </TableHead>
              {shows('tech') && (
                <TableHead className="hidden w-[11%] @5xl:table-cell">
                  <button
                    type="button"
                    className="flex items-center hover:text-foreground"
                    onClick={() => handleSort('techName')}
                  >
                    {t('table.tech')}
                    <SortIcon column="techName" />
                  </button>
                </TableHead>
              )}
              <TableHead className="w-[90px]">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('serviceDate')}
                >
                  {t('table.date')}
                  <SortIcon column="serviceDate" />
                </button>
              </TableHead>
              {/* What the customer was told. Off unless asked for, and
                  sortable, so "what is promised soonest" is one click; jobs
                  with no promise sort last either way. */}
              {showsPromised && (
                <TableHead className="w-[84px]">
                  <button
                    type="button"
                    className="flex items-center hover:text-foreground"
                    onClick={() => handleSort('promisedAt')}
                  >
                    {t('table.promised')}
                    <SortIcon column="promisedAt" />
                  </button>
                </TableHead>
              )}
              {/* When the job was last changed. Off unless asked for; its
                  first click sorts the newest change to the top. */}
              {shows('updated') && (
                <TableHead className="w-[84px]">
                  <button
                    type="button"
                    className="flex items-center hover:text-foreground"
                    onClick={() => handleSort('updatedAt')}
                  >
                    {t('table.updated')}
                    <SortIcon column="updatedAt" />
                  </button>
                </TableHead>
              )}
              {/* The last column of a fixed table: an amount wider than it
                  spills past the table's edge and gives the whole list a
                  sideways scroll bar, so it is sized for a five-figure total
                  with a currency code and the cell truncates beyond that. */}
              <TableHead className="w-[120px] text-right">
                <button
                  type="button"
                  className="flex items-center justify-end hover:text-foreground ml-auto"
                  onClick={() => handleSort('totalAmount')}
                >
                  {t('table.total')}
                  <SortIcon column="totalAmount" />
                </button>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {records.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5 + visibleColumns} className="p-0">
                  {emptyState(true)}
                </TableCell>
              </TableRow>
            ) : (
              records.map((r) => {
                const displayTotal = r.totalAmount > 0 ? r.totalAmount : r.cost
                const transitions = statusTransitions[r.status] || []
                const recordHref = r.vehicle
                  ? `/vehicles/${r.vehicle.id}/service/${r.id}`
                  : `/sales/${r.id}`
                const rowCustomer = r.customer ?? r.vehicle?.customer
                return (
                  <ContextMenu key={r.id} modal={false}>
                    <ContextMenuTrigger asChild>
                      <TableRow
                        className={`cursor-pointer transition-opacity ${navigatingId === r.id ? 'opacity-50' : ''}`}
                        {...interactiveRow(() => {
                          setNavigatingId(r.id)
                          router.push(recordHref)
                        })}
                      >
                        {shows('invoice') && (
                          <TableCell className="hidden sm:table-cell font-mono text-xs text-muted-foreground">
                            {r.invoiceNumber || '-'}
                          </TableCell>
                        )}
                        <TableCell>
                          {r.vehicle ? (
                            <TableCellLink href={`/vehicles/${r.vehicle.id}`} block>
                              {r.vehicle.licensePlate && (
                                <span className="block truncate font-mono text-sm font-medium">
                                  {r.vehicle.licensePlate}
                                </span>
                              )}
                              <p className="truncate text-xs text-muted-foreground">
                                {vehicleName(r.vehicle)}
                              </p>
                            </TableCellLink>
                          ) : (
                            <div className="min-w-0">
                              <p className="truncate text-xs text-muted-foreground">-</p>
                            </div>
                          )}
                        </TableCell>
                        {shows('customer') && (
                          <TableCell className="hidden truncate @4xl:table-cell text-muted-foreground">
                            {rowCustomer ? (
                              <TableCellLink href={`/customers/${rowCustomer.id}`}>
                                {rowCustomer.name}
                              </TableCellLink>
                            ) : (
                              '-'
                            )}
                          </TableCell>
                        )}
                        <TableCell>
                          <p className="truncate">
                            <span className="font-medium">{r.title}</span>
                            {/* What a search by PO number matched, beside the job it found. */}
                            {r.customerReference && (
                              <span
                                className="ml-2 font-mono text-xs text-muted-foreground"
                                data-testid="row-reference"
                              >
                                {r.customerReference}
                              </span>
                            )}
                          </p>
                          {shows('customer') && rowCustomer && (
                            <p className="truncate text-xs text-muted-foreground @4xl:hidden">
                              {rowCustomer.name}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1">
                            <StatusBadge kind="workOrder" status={r.status}>
                              {serviceLabel.status(r.status)}
                            </StatusBadge>
                            {r.customStatus && <CustomStatusChip status={r.customStatus} />}
                          </div>
                        </TableCell>
                        {shows('tech') && (
                          <TableCell className="hidden truncate @5xl:table-cell text-sm text-muted-foreground">
                            {r.techName || '-'}
                          </TableCell>
                        )}
                        <TableCell className="font-mono text-xs">
                          {formatDate(new Date(r.startDateTime ?? r.serviceDate))}
                        </TableCell>
                        {showsPromised && (
                          <TableCell className="text-xs">
                            {r.promisedAt ? (
                              <span
                                suppressHydrationWarning
                                title={formatDateTime(new Date(r.promisedAt))}
                                className={
                                  isPromiseOverdue(r.promisedAt, r.status)
                                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                                    : 'text-muted-foreground'
                                }
                              >
                                {promisedLabel(r)}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">-</span>
                            )}
                          </TableCell>
                        )}
                        {shows('updated') && (
                          <TableCell className="text-xs text-muted-foreground">
                            <span
                              suppressHydrationWarning
                              title={formatDateTime(new Date(r.updatedAt))}
                            >
                              {updatedLabel(r)}
                            </span>
                          </TableCell>
                        )}
                        <TableCell
                          className="truncate text-right font-semibold"
                          title={formatCurrency(displayTotal, currencyCode)}
                        >
                          {navigatingId === r.id && (
                            <Loader2 className="mr-2 inline h-3.5 w-3.5 animate-spin align-[-2px] text-muted-foreground" />
                          )}
                          {formatCurrency(displayTotal, currencyCode)}
                        </TableCell>
                      </TableRow>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="min-w-52">
                      <ContextMenuItem
                        onClick={() => {
                          setNavigatingId(r.id)
                          router.push(recordHref)
                        }}
                      >
                        <ExternalLink className="mr-2 h-4 w-4" />
                        {t('contextMenu.open')}
                      </ContextMenuItem>
                      {r.vehicle && (
                        <ContextMenuItem onClick={() => router.push(`/vehicles/${r.vehicle?.id}`)}>
                          <Car className="mr-2 h-4 w-4" />
                          {t('contextMenu.openVehicle')}
                        </ContextMenuItem>
                      )}
                      {rowCustomer && (
                        <ContextMenuItem
                          onClick={() => router.push(`/customers/${rowCustomer.id}`)}
                        >
                          <User className="mr-2 h-4 w-4" />
                          {t('contextMenu.openCustomer')}
                        </ContextMenuItem>
                      )}
                      {transitions.length > 0 && (
                        <>
                          <ContextMenuSeparator />
                          {transitions.map((tr) => (
                            <ContextMenuItem
                              key={tr.target}
                              onClick={() => handleStatusChange(r, tr.target)}
                            >
                              {t(`statusActions.${tr.actionKey}`)}
                            </ContextMenuItem>
                          ))}
                        </>
                      )}
                    </ContextMenuContent>
                  </ContextMenu>
                )
              })
            )}
            {records.length > 0 && (
              <InfiniteTableFooter state={list} colSpan={5 + visibleColumns} />
            )}
          </TableBody>
        </Table>
      </div>

      <VehiclePickerDialog
        open={showPicker}
        onOpenChange={setShowPicker}
        title={t('selectVehicle')}
      />

      {notifyCustomer && (
        <NotifyCustomerDialog
          open={showNotifyDialog}
          onOpenChange={setShowNotifyDialog}
          customer={notifyCustomer}
          vehicle={notifyVehicle}
          defaultMessage={notifyMessage}
          emailSubject={notifySubject}
          smsEnabled={smsEnabled}
          emailEnabled={emailEnabled}
          relatedEntityType="work-order"
        />
      )}
    </div>
  )
}
