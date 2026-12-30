'use client'

import { DEFAULT_CURRENCY_CODE } from '@/lib/currencies'
import { useRememberedSort } from '@/hooks/use-remembered-sort'
import { LIST_STATUS_TABS, type ListStatus, rememberListStatus } from '@/lib/list-status-preference'
import { interactiveRow } from '@/lib/interactive-row'
import { useTableKeyboardNav } from '@/hooks/use-table-keyboard-nav'
import { useDebouncedSearch } from '@/hooks/use-debounced-search'

import { useState, useCallback, useTransition, useEffect } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'
import { fitColumnWidth } from '@/lib/table-utils'
import {
  attentionClasses,
  quoteNeedsAttention,
  quoteStatusLabel,
  shownQuoteStatus,
} from '@/features/quotes/Lib/quoteStatus'
import { useDateSettings } from '@/components/date-settings-context'
import { useFormatDate } from '@/lib/use-format-date'
import { Badge } from '@/components/ui/badge'
import { StatusBadge } from '@/components/status-badge'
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
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { type ServerBatch, useInfiniteRows } from '@/components/infinite-list/use-infinite-rows'
import {
  InfiniteListCount,
  InfiniteListFooter,
  InfiniteTableFooter,
} from '@/components/infinite-list/infinite-list-footer'
import { getQuoteRows } from '@/features/quotes/Actions/getQuoteRows'
import type { Cursor } from '@/lib/keyset'
import { TableContextMenuHint } from '@/components/table-context-menu-hint'
import { TableCellLink } from '@/components/table-cell-link'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Car,
  ExternalLink,
  Loader2,
  Plus,
  Search,
  User,
  FileSignature,
} from 'lucide-react'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { NewQuoteDialog } from '@/features/quotes/Components/NewQuoteDialog'
import { ListEmpty } from '@/components/list-empty'
import { vehicleName } from '@/lib/vehicle-name'
import { typedVehicleOf } from '@/features/quotes/Lib/typedVehicle'

interface QuoteRecord {
  id: string
  quoteNumber: string | null
  /** The customer's reference / PO; null unless the workshop uses the field. */
  customerReference?: string | null
  title: string
  status: string
  totalAmount: number
  createdAt: Date
  validUntil: Date | null
  customer: { id: string; name: string } | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
  } | null
  /** A vehicle that is only on the quote, in its own columns. */
  typedVehicleYear?: number | null
  typedVehicleMake?: string | null
  typedVehicleModel?: string | null
  typedVehiclePlate?: string | null
  typedVehicleVin?: string | null
}

/** The vehicle as the row says it, saved or only on the quote. */
const shownVehicle = (q: QuoteRecord) => q.vehicle ?? typedVehicleOf(q)

/** One batch of the list; the first also carries the total and the tab counts. */
interface QuoteBatch {
  rows: QuoteRecord[]
  nextCursor: Cursor | null
  total?: number
  statusCounts?: Record<string, number>
}

const statusTitleKeys: Record<ListStatus<'quotes'>, string> = {
  all: 'list.statusAll',
  attention: 'list.statusAttention',
  draft: 'list.statusDraft',
  sent: 'list.statusSent',
  accepted: 'list.statusAccepted',
  rejected: 'list.statusRejected',
  converted: 'list.statusConverted',
}

const statusTabs = LIST_STATUS_TABS.quotes.map((key) => ({ key, titleKey: statusTitleKeys[key] }))

export function QuotesClient({
  data,
  listScope = '',
  currencyCode = DEFAULT_CURRENCY_CODE,
  search,
  statusFilter,
  sortBy = '',
  sortOrder = 'desc',
}: {
  /** The first batch, rendered on the server. */
  data: ServerBatch<QuoteBatch>
  /** The workshop, so one workshop's cached rows never show in another's. */
  listScope?: string
  currencyCode?: string
  search: string
  statusFilter: string
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
}) {
  const formatCurrency = useFormatCurrency()
  const router = useRouter()
  const { formatDate } = useFormatDate()
  const { timezone } = useDateSettings()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [isPending, startTransition] = useTransition()
  const tableNav = useTableKeyboardNav()
  useRememberedSort('quotes')
  const t = useTranslations('quotes')
  const tStatus = useTranslations('quotes.statusLabels')
  const tcm = useTranslations('common.contextMenu')

  // The same filters the page's first batch was read with, so every batch
  // after it continues that list.
  const filters = {
    search: search || undefined,
    status: statusFilter || undefined,
    sortBy: sortBy || undefined,
    sortOrder,
  }
  const list = useInfiniteRows<QuoteRecord, Cursor, QuoteBatch>({
    queryKey: ['quotes', listScope, filters],
    initial: data,
    fetchPage: (cursor) => getQuoteRows({ ...filters, cursor }),
  })
  const records = list.rows
  const statusCounts = list.firstPage.statusCounts ?? {}

  // New quote dialog state
  const [showNewDialog, setShowNewDialog] = useState(false)

  useEffect(() => {
    if (searchParams.get('create') === 'true') {
      setShowNewDialog(true)
      const params = new URLSearchParams(searchParams.toString())
      params.delete('create')
      const cleanUrl = params.toString() ? `${pathname}?${params.toString()}` : pathname
      window.history.replaceState(null, '', cleanUrl)
    }
  }, [searchParams, pathname])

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

  // Live search: filters as you type, no Enter required. Submitting the
  // form (Enter) commits immediately, bypassing the debounce.
  const {
    value: searchInput,
    setValue: setSearchInput,
    commitNow: handleSearch,
  } = useDebouncedSearch(search, (term) => navigate({ search: term }))

  const openNewDialog = () => setShowNewDialog(true)

  const handleSort = useCallback(
    (column: string) => {
      const newOrder = sortBy === column && sortOrder === 'asc' ? 'desc' : 'asc'
      navigate({ sortBy: column, sortOrder: newOrder })
    },
    [navigate, sortBy, sortOrder]
  )

  const numberLabel = t('list.columnQuoteNumber')
  const numberColumnWidth = fitColumnWidth(
    numberLabel,
    records.map((q) => q.quoteNumber),
    0.85
  )

  const SortIcon = ({ column }: { column: string }) => {
    if (sortBy !== column) return <ArrowUpDown className="ml-1 h-3 w-3 opacity-50" />
    return sortOrder === 'asc' ? (
      <ArrowUp className="ml-1 h-3 w-3" />
    ) : (
      <ArrowDown className="ml-1 h-3 w-3" />
    )
  }

  const emptyState = (bare: boolean) =>
    search ? (
      <p className="p-8 text-center text-sm text-muted-foreground">{t('list.noQuotes')}</p>
    ) : (
      <ListEmpty
        bare={bare}
        icon={FileSignature}
        title={t('list.noQuotes')}
        action={
          <Button onClick={openNewDialog} className="w-full sm:w-auto">
            <Plus className="mr-1 h-4 w-4" />
            {t('list.newQuote')}
          </Button>
        }
      />
    )

  return (
    // Everything below sizes itself off this box, not the screen: beside the
    // sidebar an upright tablet leaves a list about as much room as a phone.
    <div className="@container flex min-h-0 flex-1 flex-col gap-4">
      {/* Status filters: a single scrollable row on phones, wrapped above sm. */}
      <div className="-mx-1 flex shrink-0 gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
        {statusTabs.map((tab) => {
          const isActive = statusFilter === tab.key
          const count = tab.key === 'all' ? undefined : statusCounts[tab.key] || 0
          return (
            <Button
              key={tab.key}
              variant={isActive ? 'default' : 'outline'}
              size="sm"
              className="h-9 shrink-0 sm:h-8"
              aria-pressed={isActive}
              onClick={() => {
                rememberListStatus('quotes', tab.key)
                // "all" stays in the URL: a bare path means the remembered tab.
                navigate({ status: tab.key })
              }}
            >
              {t(tab.titleKey)}
              {count !== undefined && (
                <Badge variant="secondary" className="ml-1.5 h-5 min-w-5 px-1 text-xs">
                  {count}
                </Badge>
              )}
            </Button>
          )
        })}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        {/* The search gives way first; a long button name drops to its own line. */}
        <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-2">
          <form onSubmit={handleSearch} className="relative min-w-0 flex-1 sm:max-w-sm">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder={t('list.searchPlaceholder')}
              aria-label={t('list.searchPlaceholder')}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="h-9 pl-9"
              {...tableNav.searchInputProps}
            />
          </form>
          {isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          <span className="hidden @md:inline-flex">
            <InfiniteListCount shown={records.length} total={list.total} />
          </span>
        </div>
        <Button size="sm" onClick={openNewDialog} className="h-9 shrink-0 md:h-8">
          <Plus className="mr-1 h-3.5 w-3.5" />
          {t('list.newQuote')}
        </Button>
      </div>

      {/* Card list (phones and tablets) - only this scrolls */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto @2xl:hidden">
        {records.length === 0
          ? emptyState(false)
          : records.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => router.push(`/quotes/${q.id}`)}
                data-attention={quoteNeedsAttention(q.status) ? q.status : undefined}
                className={cn(
                  'w-full rounded-lg border bg-card p-3 text-left active:bg-muted/50',
                  attentionClasses(q.status).card
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 flex-1 truncate font-medium">{q.title}</span>
                  <span className="shrink-0 font-semibold">
                    {formatCurrency(q.totalAmount, currencyCode)}
                  </span>
                </div>
                {(q.customer || shownVehicle(q)) && (
                  <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {q.customer && (
                      <p className="flex items-center gap-1.5 truncate">
                        <User className="h-3 w-3 shrink-0" />
                        {q.customer.name}
                      </p>
                    )}
                    {shownVehicle(q) && (
                      <p className="flex items-center gap-1.5 truncate">
                        <Car className="h-3 w-3 shrink-0" />
                        {vehicleName(shownVehicle(q) ?? {})}
                        {shownVehicle(q)?.licensePlate && ` · ${shownVehicle(q)?.licensePlate}`}
                      </p>
                    )}
                  </div>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                  <StatusBadge kind="quote" status={shownQuoteStatus(q, timezone)}>
                    {quoteStatusLabel(shownQuoteStatus(q, timezone), tStatus)}
                  </StatusBadge>
                  {q.quoteNumber && <span className="font-mono">{q.quoteNumber}</span>}
                  {q.customerReference && (
                    <span className="max-w-full truncate font-mono" data-testid="row-reference">
                      {q.customerReference}
                    </span>
                  )}
                  <span className="font-mono">{formatDate(new Date(q.createdAt))}</span>
                </div>
              </button>
            ))}
        {records.length > 0 && <InfiniteListFooter state={list} />}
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
              <TableHead style={{ width: numberColumnWidth }}>
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('quoteNumber')}
                >
                  {numberLabel}
                  <SortIcon column="quoteNumber" />
                </button>
              </TableHead>
              <TableHead>
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('title')}
                >
                  {t('list.columnTitle')}
                  <SortIcon column="title" />
                </button>
              </TableHead>
              <TableHead className="hidden w-[20%] @4xl:table-cell">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('customer')}
                >
                  {t('list.columnCustomer')}
                  <SortIcon column="customer" />
                </button>
              </TableHead>
              <TableHead className="hidden w-[20%] @5xl:table-cell">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('vehicle')}
                >
                  {t('list.columnVehicle')}
                  <SortIcon column="vehicle" />
                </button>
              </TableHead>
              <TableHead className="w-36">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('status')}
                >
                  {t('list.columnStatus')}
                  <SortIcon column="status" />
                </button>
              </TableHead>
              <TableHead className="w-22.5">
                <button
                  type="button"
                  className="flex items-center hover:text-foreground"
                  onClick={() => handleSort('createdAt')}
                >
                  {t('list.columnDate')}
                  <SortIcon column="createdAt" />
                </button>
              </TableHead>
              {/* The last column of a fixed table: an amount wider than it
                  spills past the table's edge and gives the whole list a
                  sideways scroll bar, so it is sized for a five-figure total
                  with a currency code and the cell truncates beyond that. */}
              <TableHead className="w-[120px]">
                <button
                  type="button"
                  className="ml-auto flex items-center hover:text-foreground"
                  onClick={() => handleSort('totalAmount')}
                >
                  {t('list.columnTotal')}
                  <SortIcon column="totalAmount" />
                </button>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {records.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="p-0">
                  {emptyState(true)}
                </TableCell>
              </TableRow>
            ) : (
              records.map((q) => (
                <ContextMenu key={q.id} modal={false}>
                  <ContextMenuTrigger asChild>
                    <TableRow
                      data-attention={quoteNeedsAttention(q.status) ? q.status : undefined}
                      className={`cursor-pointer ${attentionClasses(q.status).row}`}
                      {...interactiveRow(() => router.push(`/quotes/${q.id}`))}
                    >
                      <TableCell
                        className={`font-mono text-xs text-muted-foreground ${attentionClasses(q.status).edge}`}
                      >
                        {q.quoteNumber || '-'}
                      </TableCell>
                      <TableCell className="truncate font-medium">
                        {q.title}
                        {/* What a search by PO number matched, beside the quote it found. */}
                        {q.customerReference && (
                          <span
                            className="ml-2 font-mono text-xs font-normal text-muted-foreground"
                            data-testid="row-reference"
                          >
                            {q.customerReference}
                          </span>
                        )}
                        {/* The columns that made way, so every row still says whose
                            quote it is and for which vehicle. */}
                        {q.customer && (
                          <p className="truncate text-xs font-normal text-muted-foreground @4xl:hidden">
                            {q.customer.name}
                          </p>
                        )}
                        {shownVehicle(q) && (
                          <p className="truncate text-xs font-normal text-muted-foreground @5xl:hidden">
                            {vehicleName(shownVehicle(q) ?? {})}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="hidden truncate @4xl:table-cell text-muted-foreground">
                        {q.customer ? (
                          <TableCellLink href={`/customers/${q.customer.id}`}>
                            {q.customer.name}
                          </TableCellLink>
                        ) : (
                          '-'
                        )}
                      </TableCell>
                      <TableCell className="hidden truncate @5xl:table-cell text-muted-foreground">
                        {q.vehicle ? (
                          <TableCellLink href={`/vehicles/${q.vehicle.id}`}>
                            {vehicleName(q.vehicle)}
                          </TableCellLink>
                        ) : (
                          // One that is only on the quote has no page to link to.
                          vehicleName(typedVehicleOf(q) ?? {}) || '-'
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          // Wraps rather than spilling into the date column
                          // when a language's word is wider than the cell.
                          kind="quote"
                          status={shownQuoteStatus(q, timezone)}
                          className="max-w-full whitespace-normal text-center leading-tight"
                        >
                          {quoteStatusLabel(shownQuoteStatus(q, timezone), tStatus)}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {formatDate(new Date(q.createdAt))}
                      </TableCell>
                      <TableCell
                        className="truncate text-right font-semibold"
                        title={formatCurrency(q.totalAmount, currencyCode)}
                      >
                        {formatCurrency(q.totalAmount, currencyCode)}
                      </TableCell>
                    </TableRow>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="min-w-52">
                    <ContextMenuItem onClick={() => router.push(`/quotes/${q.id}`)}>
                      <ExternalLink className="mr-2 h-4 w-4" />
                      {tcm('open')}
                    </ContextMenuItem>
                    {q.vehicle && (
                      <ContextMenuItem onClick={() => router.push(`/vehicles/${q.vehicle?.id}`)}>
                        <Car className="mr-2 h-4 w-4" />
                        {tcm('openVehicle')}
                      </ContextMenuItem>
                    )}
                    {q.customer && (
                      <ContextMenuItem onClick={() => router.push(`/customers/${q.customer?.id}`)}>
                        <User className="mr-2 h-4 w-4" />
                        {tcm('openCustomer')}
                      </ContextMenuItem>
                    )}
                  </ContextMenuContent>
                </ContextMenu>
              ))
            )}
            {records.length > 0 && <InfiniteTableFooter state={list} colSpan={7} />}
          </TableBody>
        </Table>
      </div>

      <NewQuoteDialog open={showNewDialog} onOpenChange={setShowNewDialog} />
    </div>
  )
}
