'use client'

import { DEFAULT_CURRENCY_CODE } from '@/lib/currencies'
import { useRememberedSort } from '@/hooks/use-remembered-sort'
import { useTableKeyboardNav } from '@/hooks/use-table-keyboard-nav'
import { formatQuantity } from '@/lib/format-quantity'
import { interactiveRow } from '@/lib/interactive-row'
import { useDebouncedSearch } from '@/hooks/use-debounced-search'
import { isLow as isLowStock } from '@/features/inventory/Lib/lowStockAlerts'

import { useState, useCallback, useTransition, useEffect } from 'react'
import { BarcodeScannerDialog } from '@/components/barcode-scanner-dialog'
import { BarcodeScanActionDialog } from '@/features/inventory/Components/BarcodeScanActionDialog'
import { useHardwareScanner } from '@/hooks/use-hardware-scanner'
import { useViewerRights } from '@/components/viewer-rights-context'
import { lookupPartByBarcode } from '@/features/inventory/Actions/lookupPartByBarcode'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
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
import { SearchableSelect } from '@/components/ui/searchable-select'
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
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { type ServerBatch, useInfiniteRows } from '@/components/infinite-list/use-infinite-rows'
import {
  InfiniteListCount,
  InfiniteListFooter,
  InfiniteTableFooter,
} from '@/components/infinite-list/infinite-list-footer'
import { getInventoryRows } from '@/features/inventory/Actions/getInventoryRows'
import { useLoadedRowSelection } from '@/hooks/use-loaded-row-selection'
import type { Cursor } from '@/lib/keyset'
import { TableContextMenuHint } from '@/components/table-context-menu-hint'
import { useGlassModal } from '@/components/glass-modal'
import { useConfirm } from '@/components/confirm-dialog'
import { ApplyMarkupDialog } from '@/features/inventory/Components/ApplyMarkupDialog'
import { SupplierInvoiceDialog } from '@/features/inventory/Components/SupplierInvoiceDialog'
import type { ScanAvailability } from '@/features/ai/Lib/scanAvailability.server'
import { InventoryPartForm } from '@/features/inventory/Components/InventoryPartForm'
import { PartTagChips } from '@/features/inventory/Components/PartTagChips'
import { markupPercentFromMultiplier } from '@/features/inventory/Lib/partPricing'
import { sameTag } from '@/features/inventory/Lib/partTags'
import { cn } from '@/lib/utils'
import {
  deleteInventoryPart,
  deleteInventoryParts,
  getInventoryPart,
} from '@/features/inventory/Actions/inventoryActions'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  AlertTriangle,
  ExternalLink,
  History,
  Loader2,
  MoreVertical,
  Pencil,
  Percent,
  ChevronLeft,
  ChevronRight,
  Plus,
  ReceiptText,
  ScanBarcode,
  Search,
  Trash2,
  X,
  Package,
} from 'lucide-react'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { toast } from 'sonner'
import { ListEmpty } from '@/components/list-empty'

interface InventoryPart {
  id: string
  partNumber: string | null
  barcode: string | null
  name: string
  description: string | null
  category: string | null
  quantity: number
  minQuantity: number
  trackStock: boolean
  unit: string | null
  unitCost: number
  costTaxPercent?: number | null
  sellPrice: number
  supplier: string | null
  supplierPhone: string | null
  supplierEmail: string | null
  supplierUrl: string | null
  imageUrl: string | null
  gallery: {
    id: string
    url: string
    fileName: string | null
    description: string | null
    sortOrder: number
  }[]
  location: string | null
  tags: string[]
}

/** The tag filter's "every tag" choice; not a value a tag can collide with. */
const ALL_TAGS = '__all__'

/** One batch of the list; the first also carries the total. */
interface InventoryBatch {
  rows: InventoryPart[]
  nextCursor: Cursor | null
  total?: number
}

export function InventoryClient({
  data,
  listScope = '',
  search,
  category,
  categories,
  tag = '',
  tags = [],
  currencyCode = DEFAULT_CURRENCY_CODE,
  markupMultiplier = 1.0,
  applyMarkupPercent = 0,
  defaultUnit = '',
  unitSystem = 'imperial',
  sortBy: initialSortBy = 'updatedAt',
  sortOrder: initialSortOrder = 'desc',
  lowStockDefault = 0,
  lowStockOnly = false,
  hasAnyReorderPoint = false,
  invoiceScan = null,
  purchaseTaxPercent = null,
}: {
  /** The first batch, rendered on the server. */
  data: ServerBatch<InventoryBatch>
  /** The workshop, so one workshop's cached rows never show in another's. */
  listScope?: string
  search: string
  category: string
  categories: string[]
  /** The tag the list is filtered by, or empty. */
  tag?: string
  /** Every tag the workshop's parts carry, for the filter and the form. */
  tags?: string[]
  currencyCode?: string
  /** The saved catalog markup, as the multiplier a new part's sell price fills in with. */
  markupMultiplier?: number
  /** The percentage the Apply Markup dialog opens with. */
  applyMarkupPercent?: number
  /** Unit pre-filled on new parts (inventory.defaultUnit setting). */
  defaultUnit?: string
  /** workshop.unitSystem, orders unit suggestions in the part form. */
  unitSystem?: string
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
  /** Org-wide fallback reorder point for parts with no minQuantity. */
  lowStockDefault?: number
  /** Whether the list is currently filtered to low-stock parts. */
  lowStockOnly?: boolean
  /** False when no part and no org default defines a reorder point. */
  hasAnyReorderPoint?: boolean
  /** Whether supplier invoices can be scanned; null for someone who may not add parts. */
  invoiceScan?: ScanAvailability | null
  /** The tax the workshop pays on parts and cannot reclaim. */
  purchaseTaxPercent?: number | null
}) {
  const formatCurrency = useFormatCurrency()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const t = useTranslations('inventory')
  const ta = useTranslations('common.a11y')
  const [isPending, startTransition] = useTransition()
  const tableNav = useTableKeyboardNav()
  useRememberedSort('inventory')
  const { may } = useViewerRights()
  const canAdd = may('create', 'inventory')
  const canChange = may('update', 'inventory')
  const [showForm, setShowForm] = useState(false)
  const [editPart, setEditPart] = useState<InventoryPart | null>(null)
  const [showMarkup, setShowMarkup] = useState(false)
  // What Apply Markup just saved. The page's own copy only arrives with the
  // refresh that follows, and a part added in between would otherwise fill in
  // at the markup that was just replaced.
  const [appliedMultiplier, setAppliedMultiplier] = useState<number | null>(null)
  const catalogMultiplier = appliedMultiplier ?? markupMultiplier
  const [showScanner, setShowScanner] = useState(false)
  const [showInvoiceScan, setShowInvoiceScan] = useState(false)
  const [galleryImages, setGalleryImages] = useState<string[]>([])
  const [galleryIndex, setGalleryIndex] = useState<number | null>(null)
  const [scannedPart, setScannedPart] = useState<{
    id: string
    name: string
    partNumber: string | null
    barcode: string | null
    quantity: number
    unit: string | null
    category: string | null
  } | null>(null)
  const [scannedBarcode, setScannedBarcode] = useState('')
  const [showScanActions, setShowScanActions] = useState(false)
  // The code of a scan nothing was found for, on its way into a new part. Kept
  // apart from the last scan, or Add Part after any scan starts with that code.
  const [newPartBarcode, setNewPartBarcode] = useState('')
  // The same filters the page's first batch was read with, so every batch
  // after it continues that list.
  const filters = {
    search: search || undefined,
    category: category || undefined,
    tag: tag || undefined,
    sortBy: initialSortBy || undefined,
    sortOrder: initialSortOrder,
    lowStock: lowStockOnly || undefined,
  }
  const list = useInfiniteRows<InventoryPart, Cursor, InventoryBatch>({
    queryKey: ['inventory', listScope, filters],
    initial: data,
    fetchPage: (cursor) => getInventoryRows({ ...filters, cursor }),
  })
  const parts = list.rows
  // Only rows on screen can be ticked, and another search, filter or sort
  // starts with none.
  const selection = useLoadedRowSelection(parts, list.listKey)
  const [isBulkDeleting, setIsBulkDeleting] = useState(false)

  useEffect(() => {
    if (searchParams.get('create') === 'true') {
      if (canAdd) setShowForm(true)
      const params = new URLSearchParams(searchParams.toString())
      params.delete('create')
      const cleanUrl = params.toString() ? `${pathname}?${params.toString()}` : pathname
      window.history.replaceState(null, '', cleanUrl)
    }
  }, [searchParams, pathname, canAdd])
  const modal = useGlassModal()
  const confirm = useConfirm()

  const handleBarcodeScan = useCallback(async (barcode: string) => {
    const result = await lookupPartByBarcode(barcode).catch(() => null)
    // Not answered is not the same as not in stock: offering to create the
    // part then makes a second one of it.
    if (!result?.success) {
      toast.error(result?.error || t('barcodeScan.lookupFailed'))
      return
    }
    setScannedBarcode(barcode)
    setScannedPart(result.data ?? null)
    setShowScanActions(true)
  }, [])

  // A scan adds a part or its stock, so it needs the right to one of them.
  const canScan = canAdd || canChange
  useHardwareScanner({ onScan: handleBarcodeScan, enabled: canScan })

  // The scanned part need not be among the rows loaded so far, or in the
  // search or category being looked at, so it is read when it is not.
  const editScannedPart = async (partId: string) => {
    let part: InventoryPart | undefined = parts.find((p) => p.id === partId)
    if (!part) {
      const result = await getInventoryPart(partId).catch(() => null)
      if (!result?.success || !result.data) {
        toast.error(result?.error || t('barcodeScan.lookupFailed'))
        return
      }
      part = result.data
    }
    setEditPart(part)
    setShowForm(true)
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
      // Pages are gone; an old link's ?page= means nothing now.
      newParams.delete('page')
      startTransition(() => {
        router.push(`${pathname}?${newParams.toString()}`)
      })
    },
    [router, pathname, searchParams]
  )

  const handleSort = useCallback(
    (column: string) => {
      const newOrder = initialSortBy === column && initialSortOrder === 'asc' ? 'desc' : 'asc'
      navigate({ sortBy: column, sortOrder: newOrder })
    },
    [navigate, initialSortBy, initialSortOrder]
  )

  const SortIcon = ({ column }: { column: string }) => {
    if (initialSortBy !== column) return <ArrowUpDown className="ml-1 h-3 w-3 opacity-50" />
    return initialSortOrder === 'asc' ? (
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

  const handleDelete = async (id: string, name: string) => {
    const ok = await confirm({
      title: t('deletePart.title'),
      description: t('deletePart.description', { name }),
      confirmLabel: t('deletePart.confirm'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    // An action that cannot reach the server throws instead of answering, so
    // it is caught and reported the way a refusal is.
    const result = await deleteInventoryPart(id).catch(() => null)
    if (result?.success) {
      router.refresh()
    } else {
      modal.open('error', t('errors.error'), result?.error || t('errors.deleteFailed'))
    }
  }

  const handleBulkDelete = async () => {
    // Only what is ticked on screen: a row that has not loaded is never in it.
    const ids = selection.selectedIds
    if (ids.length === 0) return
    // Name the first few parts so the count is not taken on trust.
    const named = selection.selectedRows.slice(0, 3)
    const ok = await confirm({
      title: t('bulkDelete.title'),
      description: t('bulkDelete.description', { count: ids.length }),
      subject: named.map((p) => ({ label: p.name, detail: p.partNumber ?? undefined })),
      subjectMore: ids.length - named.length,
      confirmLabel: t('bulkDelete.confirm'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    setIsBulkDeleting(true)
    const result = await deleteInventoryParts(ids).catch(() => null)
    if (result?.success) {
      toast.success(t('bulkDelete.success', { count: result.data?.deleted ?? ids.length }))
      selection.clear()
      router.refresh()
    } else {
      modal.open('error', t('errors.error'), result?.error || t('errors.deleteFailed'))
    }
    setIsBulkDeleting(false)
  }

  // A search or filter with no hits says so, whatever else is on: with "Low"
  // on as well, other parts may still be low. An empty Low view is ambiguous
  // on its own: it means either "nothing is running out" (good) or "nothing is
  // being watched" (needs setup). Say which, and link to the fix. Shared by the
  // card list and the table.
  const emptyMessage =
    search || category || tag ? (
      t('empty.noMatch')
    ) : lowStockOnly ? (
      hasAnyReorderPoint ? (
        t('empty.noLowStock')
      ) : (
        <div className="space-y-2">
          <p>{t('empty.noReorderPoints')}</p>
          <Link
            href="/settings/alerts"
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            {t('empty.configureReorderPoints')}
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      )
    ) : (
      <ListEmpty
        bare
        icon={Package}
        title={t('empty.noParts')}
        action={
          canAdd && (
            <Button onClick={() => setShowForm(true)} className="w-full sm:w-auto">
              <Plus className="mr-1 h-4 w-4" />
              {t('addPart')}
            </Button>
          )
        }
      />
    )

  // The filter is offered once any part has a tag, and kept while one is
  // applied even if no part carries it any more, so it can be cleared.
  const selectedTag = tag ? (tags.find((option) => sameTag(option, tag)) ?? tag) : ''
  const tagOptions = selectedTag && !tags.includes(selectedTag) ? [selectedTag, ...tags] : tags
  const showTagFilter = tagOptions.length > 0
  const filterByTag = (picked: string) =>
    navigate({ tag: sameTag(picked, selectedTag) ? undefined : picked })

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {/* Toolbar */}
      <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        {selection.count > 0 ? (
          <div className="flex flex-1 items-center gap-2">
            <span className="text-sm text-muted-foreground">
              {t('bulkDelete.selected', { count: selection.count })}
            </span>
            <Button size="sm" variant="ghost" onClick={selection.clear}>
              <X className="mr-1 h-3.5 w-3.5" />
              {t('bulkDelete.clearSelection')}
            </Button>
          </div>
        ) : (
          <div
            className={cn(
              'flex flex-1 items-center gap-2',
              // Two dropdowns and the search do not fit one phone row; the
              // search takes its own and the filters sit under it.
              showTagFilter && 'flex-wrap sm:flex-nowrap'
            )}
          >
            <form
              onSubmit={handleSearch}
              className={cn(
                'relative flex-1 sm:max-w-sm',
                showTagFilter && 'basis-full sm:basis-0'
              )}
            >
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
            <SearchableSelect
              value={category || 'all'}
              onValueChange={(v) => navigate({ category: v === 'all' ? undefined : v })}
              placeholder={t('categoryPlaceholder')}
              className="w-[120px] shrink-0 sm:w-[150px]"
              options={[
                { value: 'all', label: t('allCategories') },
                ...categories.map((cat) => ({ value: cat, label: cat })),
              ]}
            />
            {showTagFilter && (
              <SearchableSelect
                value={selectedTag || ALL_TAGS}
                onValueChange={(v) => navigate({ tag: v === ALL_TAGS ? undefined : v })}
                placeholder={t('tags.filterPlaceholder')}
                className="w-[120px] shrink-0 sm:w-[150px]"
                options={[
                  { value: ALL_TAGS, label: t('tags.all') },
                  ...tagOptions.map((option) => ({ value: option, label: option })),
                ]}
              />
            )}
            {/* Toggle rather than a third dropdown: low stock is a yes/no lens
                on the list, and it needs to be reachable from the page itself
                (the dashboard card links straight here with ?lowStock=1). */}
            <Button
              size="sm"
              variant={lowStockOnly ? 'default' : 'outline'}
              onClick={() => navigate({ lowStock: lowStockOnly ? undefined : '1' })}
              aria-pressed={lowStockOnly}
              aria-label={t('table.low')}
              title={t('table.low')}
              className="h-9 w-9 shrink-0 p-0 md:h-8 md:w-auto md:px-3"
            >
              <AlertTriangle className="h-4 w-4 md:mr-1 md:h-3.5 md:w-3.5" />
              <span className="hidden md:inline">{t('table.low')}</span>
            </Button>
            {isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            <InfiniteListCount shown={parts.length} total={list.total} />
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          {selection.count > 0 ? (
            <Button
              size="sm"
              variant="destructive"
              onClick={handleBulkDelete}
              disabled={isBulkDeleting}
              className="h-9 md:h-8"
            >
              {isBulkDeleting ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="mr-1 h-3.5 w-3.5" />
              )}
              {t('bulkDelete.deleteSelected', { count: selection.count })}
            </Button>
          ) : (
            <>
              {canScan && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowScanner(true)}
                  aria-label={t('scanBarcode')}
                  title={t('scanBarcode')}
                  className="h-9 w-9 shrink-0 p-0 sm:w-auto sm:px-3 md:h-8"
                >
                  <ScanBarcode className="h-3.5 w-3.5 sm:mr-1" />
                  <span className="hidden sm:inline">{t('scanBarcode')}</span>
                </Button>
              )}
              <div className="flex items-center gap-2">
                {invoiceScan && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowInvoiceScan(true)}
                    aria-label={t('supplierInvoice.button')}
                    title={t('supplierInvoice.button')}
                    className="h-9 w-9 shrink-0 p-0 md:h-8 xl:w-auto xl:px-3"
                  >
                    <ReceiptText className="h-3.5 w-3.5 xl:mr-1" />
                    <span className="hidden xl:inline">{t('supplierInvoice.button')}</span>
                  </Button>
                )}
                {canChange && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowMarkup(true)}
                    aria-label={t('applyMarkup')}
                    title={t('applyMarkup')}
                    className="h-9 w-9 shrink-0 p-0 sm:w-auto sm:px-3 md:h-8"
                  >
                    <Percent className="h-3.5 w-3.5 sm:mr-1" />
                    <span className="hidden sm:inline">{t('applyMarkup')}</span>
                  </Button>
                )}
                {canAdd && (
                  <Button
                    size="sm"
                    onClick={() => setShowForm(true)}
                    aria-label={t('addPart')}
                    title={t('addPart')}
                    className="h-9 w-9 shrink-0 p-0 sm:w-auto sm:px-3 md:h-8"
                  >
                    <Plus className="h-3.5 w-3.5 sm:mr-1" />
                    <span className="hidden sm:inline">{t('addPart')}</span>
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Card list (phones + small tablets) - only this scrolls */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto md:hidden">
        {parts.length === 0 ? (
          <div
            className={
              search || category || tag || lowStockOnly
                ? 'rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground'
                : 'rounded-lg border border-dashed'
            }
          >
            {emptyMessage}
          </div>
        ) : (
          parts.map((part) => {
            const isLow = isLowStock(part, lowStockDefault)
            const effective = part.sellPrice > 0 ? part.sellPrice : part.unitCost
            const thumb = part.gallery[0]?.url || part.imageUrl
            return (
              <div key={part.id} className="flex items-start gap-3 rounded-lg border bg-card p-3">
                <Checkbox
                  className="mt-1 shrink-0"
                  checked={selection.isSelected(part.id)}
                  onCheckedChange={() => selection.toggle(part.id)}
                  aria-label={ta('selectRow', { name: part.name })}
                />
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-start gap-3 text-left"
                  onClick={() => {
                    setEditPart(part)
                    setShowForm(true)
                  }}
                >
                  {thumb && (
                    <img
                      src={thumb}
                      alt={part.name}
                      className="h-10 w-10 shrink-0 rounded object-cover"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 flex-1 truncate font-medium">{part.name}</span>
                      <span className="shrink-0 font-semibold">
                        {formatCurrency(effective, currencyCode)}
                      </span>
                    </div>
                    {part.partNumber && (
                      <p className="font-mono text-xs text-muted-foreground">{part.partNumber}</p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        {t('table.inStock')}:{' '}
                        <span className="font-medium text-foreground">
                          {part.trackStock
                            ? formatQuantity(part.quantity, part.unit)
                            : t('table.notTracked')}
                        </span>
                        {isLow && (
                          <Badge variant="destructive" className="px-1.5 py-0 text-[10px]">
                            {t('table.low')}
                          </Badge>
                        )}
                      </span>
                      {part.category && <span className="truncate">{part.category}</span>}
                      {part.location && <span className="truncate">{part.location}</span>}
                      {part.supplier && <span className="truncate">{part.supplier}</span>}
                    </div>
                    {/* Read only: the card is a button, and one cannot hold another. */}
                    <PartTagChips
                      tags={part.tags}
                      max={3}
                      active={selectedTag || undefined}
                      className="mt-2"
                    />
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
                    <DropdownMenuItem
                      onClick={() => {
                        setEditPart(part)
                        setShowForm(true)
                      }}
                    >
                      <Pencil className="mr-2 h-4 w-4" />
                      {t('actions.edit')}
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href={`/inventory/${part.id}`}>
                        <History className="mr-2 h-4 w-4" />
                        {t('actions.details')}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-destructive"
                      onClick={() => handleDelete(part.id, part.name)}
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      {t('actions.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )
          })
        )}
        {parts.length > 0 && (
          <InfiniteListFooter state={list} placeholderClassName="h-[104px] rounded-lg" />
        )}
      </div>

      {/* Table (md and up) - only the rows scroll */}
      <div
        className="hidden min-h-0 flex-1 flex-col overflow-hidden rounded-lg border md:flex"
        {...tableNav.containerProps}
      >
        <TableContextMenuHint />
        <Table containerClassName="min-h-0 flex-1">
          <TableHeader sticky>
            <TableRow>
              <TableHead className="w-[40px]">
                <Checkbox
                  checked={selection.headerState}
                  onCheckedChange={selection.toggleAll}
                  aria-label={t('bulkDelete.selectLoaded', { count: parts.length })}
                  title={t('bulkDelete.selectLoaded', { count: parts.length })}
                  onClick={(e) => e.stopPropagation()}
                />
              </TableHead>
              <TableHead>
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('partNumber')}
                >
                  {t('table.partNumber')}
                  <SortIcon column="partNumber" />
                </button>
              </TableHead>
              <TableHead className="hidden lg:table-cell">{t('table.barcode')}</TableHead>
              <TableHead>
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('name')}
                >
                  {t('table.name')}
                  <SortIcon column="name" />
                </button>
              </TableHead>
              <TableHead className="hidden sm:table-cell">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('category')}
                >
                  {t('table.category')}
                  <SortIcon column="category" />
                </button>
              </TableHead>
              <TableHead>
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('quantity')}
                >
                  {t('table.inStock')}
                  <SortIcon column="quantity" />
                </button>
              </TableHead>
              <TableHead className="text-right">
                <button
                  type="button"
                  className="ml-auto flex items-center hover:text-foreground"
                  onClick={() => handleSort('unitCost')}
                >
                  {t('table.unitCost')}
                  <SortIcon column="unitCost" />
                </button>
              </TableHead>
              <TableHead className="text-right">
                <button
                  type="button"
                  className="ml-auto flex items-center hover:text-foreground"
                  onClick={() => handleSort('sellPrice')}
                >
                  {t('table.sellPrice')}
                  <SortIcon column="sellPrice" />
                </button>
              </TableHead>
              <TableHead className="hidden md:table-cell">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('supplier')}
                >
                  {t('table.supplier')}
                  <SortIcon column="supplier" />
                </button>
              </TableHead>
              <TableHead className="hidden lg:table-cell">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('location')}
                >
                  {t('table.location')}
                  <SortIcon column="location" />
                </button>
              </TableHead>
              <TableHead className="w-[50px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {parts.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={11}
                  className={
                    search || category || tag || lowStockOnly
                      ? 'h-32 text-center text-muted-foreground'
                      : 'p-0'
                  }
                >
                  {emptyMessage}
                </TableCell>
              </TableRow>
            ) : (
              parts.map((part) => {
                const isLow = isLowStock(part, lowStockDefault)
                return (
                  <ContextMenu key={part.id} modal={false}>
                    <ContextMenuTrigger asChild>
                      <TableRow
                        className="cursor-pointer"
                        {...interactiveRow(() => {
                          setEditPart(part)
                          setShowForm(true)
                        })}
                      >
                        <TableCell className="w-[40px]" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={selection.isSelected(part.id)}
                            onCheckedChange={() => selection.toggle(part.id)}
                            aria-label={ta('selectRow', { name: part.name })}
                          />
                        </TableCell>
                        <TableCell>
                          {part.partNumber ? (
                            <span className="font-mono text-sm">{part.partNumber}</span>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell">
                          {part.barcode ? (
                            <span className="font-mono text-sm">{part.barcode}</span>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            {(part.gallery[0]?.url || part.imageUrl) && (
                              <img
                                src={part.gallery[0]?.url || part.imageUrl!}
                                alt={part.name}
                                className="h-8 w-8 cursor-pointer rounded object-cover hover:opacity-80"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  const imgs =
                                    part.gallery.length > 0
                                      ? part.gallery.map((g) => g.url)
                                      : part.imageUrl
                                        ? [part.imageUrl]
                                        : []
                                  if (imgs.length === 0) return
                                  setGalleryImages(imgs)
                                  setGalleryIndex(0)
                                }}
                              />
                            )}
                            <div className="min-w-0 space-y-1">
                              <span>{part.name}</span>
                              <PartTagChips
                                tags={part.tags}
                                active={selectedTag || undefined}
                                onPick={filterByTag}
                              />
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell text-muted-foreground">
                          {part.category || '-'}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {part.trackStock ? (
                              <span>{formatQuantity(part.quantity, part.unit)}</span>
                            ) : (
                              <span className="text-muted-foreground">{t('table.notTracked')}</span>
                            )}
                            {isLow && (
                              <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                                {t('table.low')}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          {formatCurrency(part.unitCost, currencyCode)}
                        </TableCell>
                        <TableCell className="text-right">
                          {(() => {
                            const effective = part.sellPrice > 0 ? part.sellPrice : part.unitCost
                            const margin =
                              effective > 0 && part.unitCost > 0 && effective !== part.unitCost
                                ? Math.round(((effective - part.unitCost) / part.unitCost) * 100)
                                : null
                            return (
                              <div>
                                {formatCurrency(effective, currencyCode)}
                                {margin !== null && (
                                  <span className="block text-[10px] text-muted-foreground">
                                    {margin}%
                                  </span>
                                )}
                              </div>
                            )
                          })()}
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            {part.supplier || '-'}
                            {part.supplierUrl && (
                              <a
                                href={part.supplierUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="text-muted-foreground hover:text-foreground"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </span>
                        </TableCell>
                        <TableCell className="hidden lg:table-cell text-muted-foreground">
                          {part.location || '-'}
                        </TableCell>
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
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
                              <DropdownMenuItem
                                onClick={() => {
                                  setEditPart(part)
                                  setShowForm(true)
                                }}
                              >
                                <Pencil className="mr-2 h-4 w-4" />
                                {t('actions.edit')}
                              </DropdownMenuItem>
                              <DropdownMenuItem asChild>
                                <Link href={`/inventory/${part.id}`}>
                                  <History className="mr-2 h-4 w-4" />
                                  {t('actions.details')}
                                </Link>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="text-destructive"
                                onClick={() => handleDelete(part.id, part.name)}
                              >
                                <Trash2 className="mr-2 h-4 w-4" />
                                {t('actions.delete')}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="min-w-52">
                      <ContextMenuItem
                        onClick={() => {
                          setEditPart(part)
                          setShowForm(true)
                        }}
                      >
                        <Pencil className="mr-2 h-4 w-4" />
                        {t('actions.edit')}
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => router.push(`/inventory/${part.id}`)}>
                        <History className="mr-2 h-4 w-4" />
                        {t('actions.details')}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        variant="destructive"
                        onClick={() => handleDelete(part.id, part.name)}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        {t('actions.delete')}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                )
              })
            )}
            {parts.length > 0 && <InfiniteTableFooter state={list} colSpan={11} />}
          </TableBody>
        </Table>
      </div>

      <InventoryPartForm
        key={editPart?.id ?? newPartBarcode}
        open={showForm}
        onOpenChange={(open) => {
          setShowForm(open)
          if (!open) {
            setEditPart(null)
            setNewPartBarcode('')
          }
        }}
        part={editPart ?? undefined}
        markupMultiplier={catalogMultiplier}
        defaultUnit={defaultUnit}
        unitSystem={unitSystem}
        initialBarcode={!editPart ? newPartBarcode : undefined}
        categories={categories}
        tagSuggestions={tags}
      />

      {/* The form above takes the saved markup, never what is being typed
          here: a percentage that is cancelled must not price the next part. */}
      <ApplyMarkupDialog
        open={showMarkup}
        onOpenChange={setShowMarkup}
        initialPercent={
          appliedMultiplier === null
            ? applyMarkupPercent
            : markupPercentFromMultiplier(appliedMultiplier)
        }
        onApplied={(multiplier) => {
          setAppliedMultiplier(multiplier)
          router.refresh()
        }}
      />

      {invoiceScan && (
        <SupplierInvoiceDialog
          open={showInvoiceScan}
          onOpenChange={setShowInvoiceScan}
          target="stock"
          currencyCode={currencyCode}
          purchaseTaxPercent={purchaseTaxPercent}
          availability={invoiceScan}
          onReceived={() => router.refresh()}
        />
      )}

      <BarcodeScannerDialog
        open={showScanner}
        onOpenChange={setShowScanner}
        onScan={handleBarcodeScan}
        title={t('scanBarcode')}
      />

      <BarcodeScanActionDialog
        open={showScanActions}
        onOpenChange={setShowScanActions}
        part={scannedPart}
        barcode={scannedBarcode}
        canAdd={canAdd}
        canChange={canChange}
        onEditPart={editScannedPart}
        onCreatePart={(barcode) => {
          setEditPart(null)
          setNewPartBarcode(barcode)
          setShowForm(true)
        }}
      />

      {galleryIndex !== null && galleryImages.length > 0 && (
        <div
          data-shortcut-layer
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90"
          onClick={() => setGalleryIndex(null)}
        >
          <button
            type="button"
            onClick={() => setGalleryIndex(null)}
            className="absolute top-3 right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70"
          >
            <X className="h-5 w-5" />
          </button>
          {galleryImages.length > 1 && (
            <div className="absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/50 px-3 py-1 text-sm font-medium text-white">
              {galleryIndex + 1} / {galleryImages.length}
            </div>
          )}
          {galleryIndex > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setGalleryIndex(galleryIndex - 1)
              }}
              className="absolute left-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 sm:left-4 sm:h-12 sm:w-12"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
          )}
          {galleryIndex < galleryImages.length - 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setGalleryIndex(galleryIndex + 1)
              }}
              className="absolute right-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 sm:right-4 sm:h-12 sm:w-12"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          )}
          <img
            src={galleryImages[galleryIndex]}
            alt={`Image ${galleryIndex + 1}`}
            className="max-h-[85vh] max-w-[90vw] object-contain"
            draggable={false}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  )
}
