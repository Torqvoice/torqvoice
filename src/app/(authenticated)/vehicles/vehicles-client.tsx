'use client'

import { useRememberedSort } from '@/hooks/use-remembered-sort'
import { interactiveRow } from '@/lib/interactive-row'
import { fitColumnWidth } from '@/lib/table-utils'
import { useTableKeyboardNav } from '@/hooks/use-table-keyboard-nav'
import { useState, useCallback, useTransition, useRef, useEffect } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
import { getVehicleRows } from '@/features/vehicles/Actions/getVehicleRows'
import type { Cursor } from '@/lib/keyset'
import { TableContextMenuHint } from '@/components/table-context-menu-hint'
import { TableCellLink } from '@/components/table-cell-link'
import { useGlassModal } from '@/components/glass-modal'
import { useConfirm } from '@/components/confirm-dialog'
import { VehicleForm } from '@/features/vehicles/Components/VehicleForm'
import { deleteVehicle } from '@/features/vehicles/Actions/vehicleActions'
import { unarchiveVehicle } from '@/features/vehicles/Actions/unarchiveVehicle'
import { ArchiveVehicleDialog } from '@/features/vehicles/Components/ArchiveVehicleDialog'
import { ImportWizard } from '@/features/import/Components/ImportWizard'
import { toast } from 'sonner'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ExternalLink,
  Gauge,
  Grid3X3,
  LayoutGrid,
  List,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
  Wrench,
  Send,
  Car,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useFormatDate } from '@/lib/use-format-date'
import { useDateSettings } from '@/components/date-settings-context'
import { inspectionTone } from '@/features/vehicles/Lib/inspectionTone'
import { useServiceType } from '@/components/service-type-context'
import { ListEmpty } from '@/components/list-empty'
import { useViewerRights } from '@/components/viewer-rights-context'
import { vehicleName } from '@/lib/vehicle-name'

interface Vehicle {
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
  imageUrl: string | null
  customerId: string | null
  customer: { id: string; name: string; company: string | null } | null
  inspectionStatus?: { dueAt: Date | string | null; source: string } | null
  _count: { serviceRecords: number }
}

/** One batch of the list; the first also carries the total and the counts. */
interface VehicleBatch {
  rows: Vehicle[]
  nextCursor: Cursor | null
  total?: number
  archivedCount?: number
  /** Archived vehicles the search finds, sent when no active one does. */
  archivedMatches?: number
  hasInspectionData?: boolean
}

type InspectionDueFilter = 'overdue' | 30 | 90

const VIEW_COOKIE = 'torqvoice-vehicles-view'

const INSPECTION_TONE_CLASS: Record<ReturnType<typeof inspectionTone>, string> = {
  overdue: 'border-destructive/40 bg-destructive/10 text-destructive',
  soon: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  later: 'border-border bg-muted text-muted-foreground',
}

export function VehiclesClient({
  data,
  listScope = '',
  search,
  sortBy = '',
  sortOrder = 'desc',
  initialView = 'table',
  isArchived = false,
  archivedCount = 0,
  inspectionDue,
  hasInspectionData = false,
}: {
  /** The first batch, rendered on the server. */
  data: ServerBatch<VehicleBatch>
  /** The workshop, so one workshop's cached rows never show in another's. */
  listScope?: string
  search: string
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
  initialView?: 'table' | 'grid' | 'grid6'
  isArchived?: boolean
  archivedCount?: number
  /** Active periodic-inspection filter, from the URL. */
  inspectionDue?: InspectionDueFilter
  /** Whether any vehicle has an inspection date, which is when the filter is offered. */
  hasInspectionData?: boolean
}) {
  const serviceType = useServiceType()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [isPending, startTransition] = useTransition()
  const t = useTranslations('vehicles.list')
  const tc = useTranslations('common.buttons')
  const tcm = useTranslations('common.contextMenu')
  const { formatDate } = useFormatDate()
  const { timezone } = useDateSettings()
  const { may } = useViewerRights()
  const canAdd = may('create', 'vehicles')
  // A vehicle file brings its owners along, so importing one adds both.
  const canImport = canAdd && may('create', 'customers')
  const [showForm, setShowForm] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [createCustomerId, setCreateCustomerId] = useState<string | undefined>(undefined)
  const [editVehicle, setEditVehicle] = useState<Vehicle | null>(null)
  const [view, setView] = useState<'table' | 'grid' | 'grid6'>(initialView)
  const [archiveTarget, setArchiveTarget] = useState<{ id: string; name: string } | null>(null)
  const tableNav = useTableKeyboardNav()
  useRememberedSort('vehicles')
  const modal = useGlassModal()
  const confirm = useConfirm()

  useEffect(() => {
    if (searchParams.get('create') === 'true') {
      if (canAdd) {
        setCreateCustomerId(searchParams.get('customerId') || undefined)
        setShowForm(true)
      }
      const params = new URLSearchParams(searchParams.toString())
      params.delete('create')
      params.delete('customerId')
      const cleanUrl = params.toString() ? `${pathname}?${params.toString()}` : pathname
      window.history.replaceState(null, '', cleanUrl)
    }
  }, [searchParams, pathname, canAdd])

  // The same filters the page's first batch was read with, so every batch
  // after it continues that list.
  const filters = {
    search: search || undefined,
    archived: isArchived,
    sortBy: sortBy || undefined,
    sortOrder,
    inspectionDue,
  }
  const list = useInfiniteRows<Vehicle, Cursor, VehicleBatch>({
    queryKey: ['vehicles', listScope, filters],
    initial: data,
    fetchPage: (cursor) => getVehicleRows({ ...filters, cursor }),
  })
  const vehicles = list.rows
  const archivedMatches = list.firstPage.archivedMatches ?? 0

  const toggleView = (v: 'table' | 'grid' | 'grid6') => {
    setView(v)
    document.cookie = `${VIEW_COOKIE}=${v};path=/;max-age=${60 * 60 * 24 * 365}`
  }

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
      // The list loads more as it scrolls; an old page number means nothing.
      newParams.delete('page')
      newParams.delete('pageSize')
      startTransition(() => {
        router.push(`${pathname}?${newParams.toString()}`)
      })
    },
    [router, pathname, searchParams]
  )

  const handleSort = useCallback(
    (column: string) => {
      const newOrder = sortBy === column && sortOrder === 'asc' ? 'desc' : 'asc'
      navigate({ sortBy: column, sortOrder: newOrder })
    },
    [navigate, sortBy, sortOrder]
  )

  const mileageLabel = serviceType === 'marine' ? t('table.mileageMarine') : t('table.mileage')
  const columnWidths = {
    plate: fitColumnWidth(
      t('table.plate'),
      vehicles.map((v) => v.licensePlate)
    ),
    mileage: fitColumnWidth(
      mileageLabel,
      vehicles.map((v) => new Intl.NumberFormat('en-US').format(v.mileage))
    ),
    services: fitColumnWidth(
      t('table.services'),
      vehicles.map((v) => v._count.serviceRecords)
    ),
  }

  const SortIcon = ({ column }: { column: string }) => {
    if (sortBy !== column) return <ArrowUpDown className="ml-1 h-3 w-3 opacity-50" />
    return sortOrder === 'asc' ? (
      <ArrowUp className="ml-1 h-3 w-3" />
    ) : (
      <ArrowDown className="ml-1 h-3 w-3" />
    )
  }

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleSearchChange = useCallback(
    (value: string) => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      debounceRef.current = setTimeout(() => {
        navigate({ search: value || undefined })
      }, 300)
    },
    [navigate]
  )

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [])

  const handleDelete = async (id: string, name: string) => {
    const ok = await confirm({
      title: t('deleteTitle'),
      description: t('deleteDescription', { name }),
      confirmLabel: tc('delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    // An action that cannot reach the server throws instead of answering, so
    // it is caught and reported the way a refusal is.
    const result = await deleteVehicle(id).catch(() => null)
    if (result?.success) {
      router.refresh()
    } else {
      modal.open('error', 'Error', result?.error || t('deleteError'))
    }
  }

  const handleUnarchive = async (id: string, name: string) => {
    const ok = await confirm({
      title: t('unarchiveTitle'),
      description: t('unarchiveDescription', { name }),
      confirmLabel: t('unarchive'),
    })
    if (!ok) return
    const result = await unarchiveVehicle(id)
    if (result.success) {
      toast.success(t('vehicleUnarchived'))
      router.refresh()
    } else {
      modal.open('error', 'Error', result.error || t('unarchiveError'))
    }
  }

  const emptyState =
    search || isArchived || inspectionDue ? (
      <div className="flex min-h-32 shrink-0 flex-col items-center justify-center gap-3 rounded-lg border p-4 text-center text-muted-foreground">
        {search
          ? t('emptySearch')
          : isArchived
            ? t('emptyArchived')
            : inspectionDue === 'overdue'
              ? t('emptyInspectionOverdue')
              : t('emptyInspectionDue')}
        {/* The car is here, only put away: adding it again would split its history. */}
        {search && !isArchived && archivedMatches > 0 && (
          <Button
            variant="outline"
            onClick={() => navigate({ archived: 'true', due: undefined })}
            className="text-foreground"
          >
            <Archive className="mr-1.5 h-4 w-4" />
            {t('foundInArchived', { count: archivedMatches })}
          </Button>
        )}
      </div>
    ) : (
      <ListEmpty
        icon={Car}
        title={t('empty')}
        action={
          canAdd && (
            <Button onClick={() => setShowForm(true)} className="w-full sm:w-auto">
              <Plus className="mr-1 h-4 w-4" />
              {t('addVehicle')}
            </Button>
          )
        }
        secondary={
          canImport && (
            <Button variant="ghost" size="sm" onClick={() => setShowImport(true)}>
              <Upload className="mr-1 h-3.5 w-3.5" />
              {t('importVehicles')}
            </Button>
          )
        }
      />
    )

  return (
    // Everything below sizes itself off this box, not the screen: beside the
    // sidebar an upright tablet leaves a list about as much room as a phone.
    <div className="@container flex min-h-0 flex-1 flex-col gap-4">
      {/* Toolbar */}
      {/* One wrapping row. While it is narrow the search and the add button lead,
          and the rest follows below them, each still saying what it is. */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div className="order-3 flex shrink-0 gap-1 rounded-lg border p-1 @4xl:order-none">
          <button
            onClick={() => router.push('/vehicles')}
            className={`rounded-md px-3 py-1.5 text-xs @4xl:py-1 font-medium transition-colors ${
              !isArchived
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('active')}
          </button>
          <button
            onClick={() => router.push('/vehicles?archived=true')}
            className={`rounded-md px-3 py-1.5 text-xs @4xl:py-1 font-medium transition-colors ${
              isArchived
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('archived')}
            {archivedCount > 0 ? ` (${archivedCount})` : ''}
          </button>
        </div>
        {hasInspectionData && !isArchived && (
          <div className="order-3 hidden shrink-0 gap-1 rounded-lg border p-1 sm:flex @4xl:order-none">
            {(
              [
                ['overdue', t('inspectionOverdue')],
                [30, t('inspectionDue30')],
                [90, t('inspectionDue90')],
              ] as [InspectionDueFilter, string][]
            ).map(([value, label]) => (
              <button
                key={String(value)}
                type="button"
                onClick={() =>
                  router.push(inspectionDue === value ? '/vehicles' : `/vehicles?due=${value}`)
                }
                className={`rounded-md px-3 py-1.5 text-xs @4xl:py-1 font-medium transition-colors ${
                  inspectionDue === value
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {inspectionDue && !isArchived && (
          <Button
            variant="outline"
            size="sm"
            className="order-3 hidden sm:inline-flex @4xl:order-none"
            onClick={() =>
              router.push(
                `/vehicles/inspection-reminders?due=${inspectionDue === 'overdue' ? 30 : inspectionDue}`
              )
            }
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {t('remindCustomers')}
          </Button>
        )}
        <div className="relative order-1 min-w-0 flex-[1_1_9rem] @4xl:order-none @4xl:max-w-sm">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            defaultValue={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="h-9 pl-9"
            {...tableNav.searchInputProps}
          />
        </div>
        {isPending && (
          <Loader2 className="order-1 h-4 w-4 animate-spin text-muted-foreground @4xl:order-none" />
        )}
        <span className="order-1 hidden @md:inline-flex @4xl:order-none">
          <InfiniteListCount shown={vehicles.length} total={list.total} />
        </span>
        <div className="order-3 ml-auto flex shrink-0 items-center rounded-md border @4xl:order-none">
          <Button
            variant={view === 'table' ? 'secondary' : 'ghost'}
            size="icon"
            className="h-9 w-9 rounded-r-none md:h-8 md:w-8"
            onClick={() => toggleView('table')}
            aria-label={t('viewTable')}
            title={t('viewTable')}
            aria-pressed={view === 'table'}
          >
            <List className="h-4 w-4" />
          </Button>
          <Button
            variant={view === 'grid' ? 'secondary' : 'ghost'}
            size="icon"
            className="h-9 w-9 rounded-l-none border-l md:h-8 md:w-8 lg:rounded-none lg:border-x"
            onClick={() => toggleView('grid')}
            aria-label={t('viewGrid')}
            title={t('viewGrid')}
            aria-pressed={view === 'grid'}
          >
            <LayoutGrid className="h-4 w-4" />
          </Button>
          <Button
            variant={view === 'grid6' ? 'secondary' : 'ghost'}
            size="icon"
            className="hidden h-9 w-9 rounded-l-none md:h-8 md:w-8 lg:inline-flex"
            onClick={() => toggleView('grid6')}
            aria-label={t('viewLargeGrid')}
            title={t('viewLargeGrid')}
            aria-pressed={view === 'grid6'}
          >
            <Grid3X3 className="h-4 w-4" />
          </Button>
        </div>
        {!isArchived && (
          <>
            {canImport && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowImport(true)}
                className="order-3 h-9 shrink-0 md:h-8 @4xl:order-none"
              >
                <Upload className="mr-1 h-3.5 w-3.5" />
                {t('importVehicles')}
              </Button>
            )}
            {canAdd && (
              <Button
                size="sm"
                onClick={() => setShowForm(true)}
                className="order-2 h-9 shrink-0 md:h-8 @4xl:order-none"
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                {t('addVehicle')}
              </Button>
            )}
          </>
        )}
      </div>

      {vehicles.length === 0 ? (
        emptyState
      ) : view === 'table' ? (
        <>
          {/* Card list (phones and tablets) - only this scrolls */}
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto @2xl:hidden">
            {vehicles.map((v) => (
              <div key={v.id} className="flex items-start gap-2 rounded-lg border bg-card p-3">
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => router.push(`/vehicles/${v.id}`)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 flex-1 truncate font-medium">{vehicleName(v)}</span>
                    {v.licensePlate && (
                      <span className="shrink-0 font-mono text-sm">{v.licensePlate}</span>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {v.fleetNumber && (
                      <span className="font-mono" title={t('fleetNumber')}>
                        {v.fleetNumber}
                      </span>
                    )}
                    {v.customer && <span className="truncate">{v.customer.name}</span>}
                    <span className="font-mono">
                      {new Intl.NumberFormat('en-US').format(v.mileage)}
                    </span>
                    <span>
                      {t('table.services')}: {v._count.serviceRecords}
                    </span>
                    {v.inspectionStatus?.dueAt && (
                      <span
                        className={`rounded border px-1.5 py-0.5 ${INSPECTION_TONE_CLASS[inspectionTone(v.inspectionStatus.dueAt, timezone)]}`}
                      >
                        {t('inspectionDue', { date: formatDate(v.inspectionStatus.dueAt) })}
                      </span>
                    )}
                  </div>
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="-mr-1 h-9 w-9 shrink-0"
                      aria-label={t('openMenu')}
                    >
                      <MoreVertical className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {!isArchived && (
                      <DropdownMenuItem
                        onClick={() => {
                          setEditVehicle(v)
                          setShowForm(true)
                        }}
                      >
                        <Pencil className="mr-2 h-4 w-4" />
                        {t('edit')}
                      </DropdownMenuItem>
                    )}
                    {isArchived ? (
                      <DropdownMenuItem onClick={() => handleUnarchive(v.id, `${vehicleName(v)}`)}>
                        <ArchiveRestore className="mr-2 h-4 w-4" />
                        {t('unarchive')}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        onClick={() => setArchiveTarget({ id: v.id, name: `${vehicleName(v)}` })}
                      >
                        <Archive className="mr-2 h-4 w-4" />
                        {t('archive')}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      className="text-destructive"
                      onClick={() => handleDelete(v.id, `${vehicleName(v)}`)}
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      {t('delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ))}
            <InfiniteListFooter state={list} />
          </div>

          {/* Table, once there is room for it - only the rows scroll */}
          <div
            className="hidden min-h-0 flex-1 flex-col overflow-hidden rounded-lg border @2xl:flex"
            {...tableNav.containerProps}
          >
            <TableContextMenuHint />
            <Table containerClassName="min-h-0 flex-1" className="table-fixed">
              <TableHeader sticky>
                <TableRow>
                  <TableHead style={{ width: columnWidths.plate }}>
                    <button
                      type="button"
                      className="flex items-center hover:text-foreground"
                      onClick={() => handleSort('plate')}
                    >
                      {t('table.plate')}
                      <SortIcon column="plate" />
                    </button>
                  </TableHead>
                  <TableHead>
                    <button
                      type="button"
                      className="flex items-center hover:text-foreground"
                      onClick={() => handleSort('vehicle')}
                    >
                      {t('table.vehicle')}
                      <SortIcon column="vehicle" />
                    </button>
                  </TableHead>
                  <TableHead className="hidden w-[24%] sm:table-cell">
                    <button
                      type="button"
                      className="flex items-center hover:text-foreground"
                      onClick={() => handleSort('customer')}
                    >
                      {t('table.customer')}
                      <SortIcon column="customer" />
                    </button>
                  </TableHead>
                  <TableHead
                    className="hidden md:table-cell"
                    style={{ width: columnWidths.mileage }}
                  >
                    <button
                      type="button"
                      className="ml-auto flex items-center hover:text-foreground"
                      onClick={() => handleSort('mileage')}
                    >
                      {mileageLabel}
                      <SortIcon column="mileage" />
                    </button>
                  </TableHead>
                  <TableHead style={{ width: columnWidths.services }}>
                    <button
                      type="button"
                      className="mx-auto flex items-center hover:text-foreground"
                      onClick={() => handleSort('services')}
                    >
                      {t('table.services')}
                      <SortIcon column="services" />
                    </button>
                  </TableHead>
                  <TableHead className="w-[50px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {vehicles.map((v) => (
                  <ContextMenu key={v.id} modal={false}>
                    <ContextMenuTrigger asChild>
                      <TableRow
                        className="cursor-pointer"
                        {...interactiveRow(() => router.push(`/vehicles/${v.id}`))}
                      >
                        <TableCell className="truncate font-mono text-sm">
                          {v.licensePlate || '-'}
                        </TableCell>
                        <TableCell className="truncate">
                          <span className="font-medium">{vehicleName(v)}</span>
                          {v.fleetNumber && (
                            <span
                              className="ml-2 font-mono text-xs text-muted-foreground"
                              title={t('fleetNumber')}
                            >
                              {v.fleetNumber}
                            </span>
                          )}
                          {v.inspectionStatus?.dueAt && (
                            <span
                              className={`ml-2 rounded border px-1.5 py-0.5 font-sans text-xs ${INSPECTION_TONE_CLASS[inspectionTone(v.inspectionStatus.dueAt, timezone)]}`}
                            >
                              {t('inspectionDue', { date: formatDate(v.inspectionStatus.dueAt) })}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="hidden truncate sm:table-cell text-muted-foreground">
                          {v.customer ? (
                            <TableCellLink href={`/customers/${v.customer.id}`}>
                              {v.customer.name}
                            </TableCellLink>
                          ) : (
                            '-'
                          )}
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-right font-mono text-sm">
                          {new Intl.NumberFormat('en-US').format(v.mileage)}
                        </TableCell>
                        <TableCell className="text-center">{v._count.serviceRecords}</TableCell>
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                aria-label={t('openMenu')}
                              >
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {!isArchived && (
                                <DropdownMenuItem
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setEditVehicle(v)
                                    setShowForm(true)
                                  }}
                                >
                                  <Pencil className="mr-2 h-4 w-4" />
                                  {t('edit')}
                                </DropdownMenuItem>
                              )}
                              {isArchived ? (
                                <DropdownMenuItem
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleUnarchive(v.id, `${vehicleName(v)}`)
                                  }}
                                >
                                  <ArchiveRestore className="mr-2 h-4 w-4" />
                                  {t('unarchive')}
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setArchiveTarget({
                                      id: v.id,
                                      name: `${vehicleName(v)}`,
                                    })
                                  }}
                                >
                                  <Archive className="mr-2 h-4 w-4" />
                                  {t('archive')}
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                className="text-destructive"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleDelete(v.id, `${vehicleName(v)}`)
                                }}
                              >
                                <Trash2 className="mr-2 h-4 w-4" />
                                {t('delete')}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="min-w-52">
                      <ContextMenuItem onClick={() => router.push(`/vehicles/${v.id}`)}>
                        <ExternalLink className="mr-2 h-4 w-4" />
                        {tcm('open')}
                      </ContextMenuItem>
                      {v.customer && (
                        <ContextMenuItem
                          onClick={() => router.push(`/customers/${v.customer?.id}`)}
                        >
                          <Users className="mr-2 h-4 w-4" />
                          {tcm('openCustomer')}
                        </ContextMenuItem>
                      )}
                      <ContextMenuSeparator />
                      {!isArchived && (
                        <ContextMenuItem
                          onClick={() => {
                            setEditVehicle(v)
                            setShowForm(true)
                          }}
                        >
                          <Pencil className="mr-2 h-4 w-4" />
                          {t('edit')}
                        </ContextMenuItem>
                      )}
                      {isArchived ? (
                        <ContextMenuItem onClick={() => handleUnarchive(v.id, `${vehicleName(v)}`)}>
                          <ArchiveRestore className="mr-2 h-4 w-4" />
                          {t('unarchive')}
                        </ContextMenuItem>
                      ) : (
                        <ContextMenuItem
                          onClick={() => setArchiveTarget({ id: v.id, name: `${vehicleName(v)}` })}
                        >
                          <Archive className="mr-2 h-4 w-4" />
                          {t('archive')}
                        </ContextMenuItem>
                      )}
                      <ContextMenuItem
                        variant="destructive"
                        onClick={() => handleDelete(v.id, `${vehicleName(v)}`)}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        {t('delete')}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                ))}
                <InfiniteTableFooter state={list} colSpan={6} />
              </TableBody>
            </Table>
          </div>
        </>
      ) : isPending ? (
        /* Grid skeleton */
        <div
          className={`-m-1 grid min-h-0 flex-1 auto-rows-max content-start gap-4 overflow-y-auto p-1 sm:grid-cols-2 lg:grid-cols-3 ${view === 'grid6' ? 'xl:grid-cols-4 2xl:grid-cols-6' : 'xl:grid-cols-4'}`}
        >
          {Array.from({ length: view === 'grid6' ? 12 : 6 }).map((_, i) => (
            <Card key={i} className="overflow-hidden border-0 py-0 gap-0 shadow-sm">
              <Skeleton className="aspect-[16/10] rounded-none" />
              <CardContent className="flex items-center justify-between px-4 py-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-4 w-16" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        /* Grid view. Rows are sized to their content explicitly: the cards
           clip their hover zoom with overflow-hidden, which makes each one
           a scroll container whose minimum height is zero, so auto rows in
           this fixed-height list would split its height evenly between
           every row on the page instead. On a phone that was one thin
           strip per vehicle; on a desktop the title was clipped away. */
        <div
          className={`-m-1 grid min-h-0 flex-1 auto-rows-max content-start gap-4 overflow-y-auto p-1 sm:grid-cols-2 lg:grid-cols-3 ${view === 'grid6' ? 'xl:grid-cols-4 2xl:grid-cols-6' : 'xl:grid-cols-4'}`}
        >
          {vehicles.map((v) => (
            <ContextMenu key={v.id} modal={false}>
              <ContextMenuTrigger asChild>
                <Card className="group overflow-hidden border-0 py-0 gap-0 shadow-sm transition-all hover:shadow-lg hover:-translate-y-0.5">
                  <Link href={`/vehicles/${v.id}`}>
                    <div className="relative aspect-[16/10] overflow-hidden bg-muted">
                      <Image
                        src={v.imageUrl || '/car_placeholder.avif'}
                        alt={`${vehicleName(v)}`}
                        fill
                        unoptimized
                        className="object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <div className="absolute inset-x-0 bottom-0 h-3/4 bg-gradient-to-t from-black/70 via-black/35 to-transparent" />
                      <div
                        className={`absolute inset-x-0 bottom-0 ${view === 'grid6' ? 'p-2' : 'p-4'}`}
                      >
                        <h3
                          className={`font-bold text-white drop-shadow-sm ${view === 'grid6' ? 'text-sm' : 'text-lg'}`}
                        >
                          {vehicleName(v)}
                        </h3>
                        {v.licensePlate && (
                          <p
                            className={`font-mono text-white/80 ${view === 'grid6' ? 'text-[10px]' : 'mt-0.5 text-xs'}`}
                          >
                            {v.licensePlate}
                          </p>
                        )}
                        {v.fleetNumber && (
                          <p
                            className={`font-mono text-white/80 ${view === 'grid6' ? 'text-[10px]' : 'text-xs'}`}
                            title={t('fleetNumber')}
                          >
                            {v.fleetNumber}
                          </p>
                        )}
                      </div>
                      {/* The menu shows on hover with a mouse and always on a
                          touch screen, which has no hover to show it. */}
                      <div className="absolute right-2 top-2 transition-opacity focus-within:opacity-100 group-hover:opacity-100 pointer-fine:opacity-0 has-data-[state=open]:opacity-100">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild onClick={(e) => e.preventDefault()}>
                            <Button
                              variant="secondary"
                              size="icon"
                              className="h-8 w-8"
                              aria-label={t('openMenu')}
                            >
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {!isArchived && (
                              <DropdownMenuItem
                                onClick={(e) => {
                                  e.preventDefault()
                                  setEditVehicle(v)
                                  setShowForm(true)
                                }}
                              >
                                <Pencil className="mr-2 h-4 w-4" />
                                {t('edit')}
                              </DropdownMenuItem>
                            )}
                            {isArchived ? (
                              <DropdownMenuItem
                                onClick={(e) => {
                                  e.preventDefault()
                                  handleUnarchive(v.id, `${vehicleName(v)}`)
                                }}
                              >
                                <ArchiveRestore className="mr-2 h-4 w-4" />
                                {t('unarchive')}
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                onClick={(e) => {
                                  e.preventDefault()
                                  setArchiveTarget({
                                    id: v.id,
                                    name: `${vehicleName(v)}`,
                                  })
                                }}
                              >
                                <Archive className="mr-2 h-4 w-4" />
                                {t('archive')}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              className="text-destructive"
                              onClick={(e) => {
                                e.preventDefault()
                                handleDelete(v.id, `${vehicleName(v)}`)
                              }}
                            >
                              <Trash2 className="mr-2 h-4 w-4" />
                              {t('delete')}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                    <CardContent
                      className={`flex items-center justify-between gap-3 ${view === 'grid6' ? 'px-2 py-1.5 text-xs' : 'px-4 py-2 text-sm'}`}
                    >
                      <div className="flex shrink-0 items-center gap-1.5 text-foreground">
                        <Gauge className={view === 'grid6' ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
                        <span className="font-medium">
                          {new Intl.NumberFormat('en-US').format(v.mileage)}
                        </span>
                      </div>
                      <div
                        className={`flex min-w-0 items-center ${view === 'grid6' ? 'gap-2' : 'gap-3'} text-foreground`}
                      >
                        {v.customer && (
                          <span
                            className={`truncate ${view === 'grid6' ? 'hidden text-[10px] xl:inline' : 'text-xs'}`}
                          >
                            {v.customer.name}
                          </span>
                        )}
                        <div className="flex shrink-0 items-center gap-1">
                          <Wrench className={view === 'grid6' ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
                          <span>{v._count.serviceRecords}</span>
                        </div>
                      </div>
                    </CardContent>
                  </Link>
                </Card>
              </ContextMenuTrigger>
              <ContextMenuContent className="min-w-52">
                <ContextMenuItem onClick={() => router.push(`/vehicles/${v.id}`)}>
                  <ExternalLink className="mr-2 h-4 w-4" />
                  {tcm('open')}
                </ContextMenuItem>
                {v.customer && (
                  <ContextMenuItem onClick={() => router.push(`/customers/${v.customer?.id}`)}>
                    <Users className="mr-2 h-4 w-4" />
                    {tcm('openCustomer')}
                  </ContextMenuItem>
                )}
                <ContextMenuSeparator />
                {!isArchived && (
                  <ContextMenuItem
                    onClick={() => {
                      setEditVehicle(v)
                      setShowForm(true)
                    }}
                  >
                    <Pencil className="mr-2 h-4 w-4" />
                    {t('edit')}
                  </ContextMenuItem>
                )}
                {isArchived ? (
                  <ContextMenuItem onClick={() => handleUnarchive(v.id, `${vehicleName(v)}`)}>
                    <ArchiveRestore className="mr-2 h-4 w-4" />
                    {t('unarchive')}
                  </ContextMenuItem>
                ) : (
                  <ContextMenuItem
                    onClick={() => setArchiveTarget({ id: v.id, name: `${vehicleName(v)}` })}
                  >
                    <Archive className="mr-2 h-4 w-4" />
                    {t('archive')}
                  </ContextMenuItem>
                )}
                <ContextMenuItem
                  variant="destructive"
                  onClick={() => handleDelete(v.id, `${vehicleName(v)}`)}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {t('delete')}
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          ))}
          {/* The end of the grid spans every column, so its placeholders and
              last line sit under the cards rather than in one cell. */}
          <div className="col-span-full space-y-2">
            <InfiniteListFooter state={list} slot="grid" placeholderClassName="h-24 rounded-xl" />
          </div>
        </div>
      )}

      <ImportWizard open={showImport} onOpenChange={setShowImport} entity="vehicles" lockEntity />

      <VehicleForm
        open={showForm}
        onOpenChange={(open) => {
          setShowForm(open)
          if (!open) {
            setEditVehicle(null)
            setCreateCustomerId(undefined)
          }
        }}
        vehicle={editVehicle ?? undefined}
        defaultCustomerId={createCustomerId}
      />

      <ArchiveVehicleDialog
        open={!!archiveTarget}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null)
        }}
        vehicleId={archiveTarget?.id ?? ''}
        vehicleName={archiveTarget?.name ?? ''}
      />
    </div>
  )
}
