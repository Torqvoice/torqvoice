'use client'

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { type ServerBatch, useInfiniteRows } from '@/components/infinite-list/use-infinite-rows'
import {
  InfiniteListCount,
  InfiniteListFooter,
  InfiniteTableFooter,
} from '@/components/infinite-list/infinite-list-footer'
import { getStockMovementRows } from '@/features/inventory/Actions/getStockMovementRows'
import type { Cursor } from '@/lib/keyset'
import { InventoryPartForm } from '@/features/inventory/Components/InventoryPartForm'
import { PartTagChips } from '@/features/inventory/Components/PartTagChips'
import { STOCK_MOVEMENT_REASONS } from '@/features/inventory/Lib/stockMovementReasons'
import { isLow as isLowStock } from '@/features/inventory/Lib/lowStockAlerts'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { formatQuantity } from '@/lib/format-quantity'
import { ArrowLeft, ArrowUpRight, Pencil } from 'lucide-react'

interface Movement {
  id: string
  delta: number
  quantityAfter: number
  reason: string
  note: string | null
  createdAt: string
  /** Pre-formatted on the server so SSR and hydration agree. */
  createdAtLabel: string
  userName: string | null
  serviceRecordId: string | null
  vehicleId: string | null
  label: string | null
  vehicle: string | null
}

/** One batch of the history; the first also carries the total. */
interface MovementBatch {
  rows: Movement[]
  nextCursor: Cursor | null
  total?: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Part = any

export function PartDetailClient({
  part,
  movements: firstBatch,
  listScope = '',
  reason,
  currencyCode,
  markupMultiplier,
  categories,
  tagSuggestions = [],
  lowStockDefault,
  unitSystem,
}: {
  part: Part
  /** The history's first batch, rendered on the server. */
  movements: ServerBatch<MovementBatch>
  /** The workshop, so one workshop's cached rows never show in another's. */
  listScope?: string
  reason: string
  currencyCode: string
  markupMultiplier: number
  categories: string[]
  /** Tags the workshop's parts carry, suggested in the edit form. */
  tagSuggestions?: string[]
  lowStockDefault: number
  /** workshop.unitSystem, orders unit suggestions in the edit form. */
  unitSystem?: string
}) {
  const t = useTranslations('inventory')
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const formatCurrency = useFormatCurrency()
  const [showForm, setShowForm] = useState(false)

  const navigate = useCallback(
    (params: Record<string, string | number | undefined>) => {
      const next = new URLSearchParams(searchParams.toString())
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === '') next.delete(key)
        else next.set(key, String(value))
      }
      // Pages are gone; an old link's ?page= means nothing now.
      next.delete('page')
      const qs = next.toString()
      router.push(qs ? `${pathname}?${qs}` : pathname)
    },
    [router, pathname, searchParams]
  )

  // The same part and reason the page's first batch was read with, so every
  // batch after it continues that history.
  const filters = { inventoryPartId: part.id as string, reason: reason || undefined }
  const list = useInfiniteRows<Movement, Cursor, MovementBatch>({
    queryKey: ['stock-movements', listScope, filters],
    initial: firstBatch,
    fetchPage: (cursor) => getStockMovementRows({ ...filters, cursor }),
  })
  const movements = list.rows

  // Same rule as the alert engine, so the badge never disagrees with alerts.
  const isLow = isLowStock(part, lowStockDefault)

  const reasonLabel = (value: string) => {
    switch (value) {
      case 'service_record':
        return t('history.reasons.service_record')
      case 'service_record_deleted':
        return t('history.reasons.service_record_deleted')
      case 'quote_conversion':
        return t('history.reasons.quote_conversion')
      case 'manual_adjustment':
        return t('history.reasons.manual_adjustment')
      case 'bulk_markup':
        return t('history.reasons.bulk_markup')
      case 'stock_tracking_off':
        return t('history.reasons.stock_tracking_off')
      case 'supplier_invoice':
        return t('history.reasons.supplier_invoice')
      default:
        // A row written by a newer build may carry a reason this one has no
        // translation for; show the raw value rather than an empty cell.
        return value
    }
  }

  return (
    <div className="space-y-6 p-4 pt-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Button variant="ghost" size="sm" asChild className="-ml-2 h-7">
            <Link href="/inventory">
              <ArrowLeft className="mr-1 h-3.5 w-3.5" />
              {t('history.backToInventory')}
            </Link>
          </Button>
          <h1 className="text-2xl font-bold tracking-tight">{part.name}</h1>
          <p className="text-sm text-muted-foreground">
            {[part.partNumber, part.category, part.location].filter(Boolean).join(' · ') || '—'}
          </p>
          <PartTagChips
            tags={part.tags ?? []}
            max={12}
            onPick={(tag) => router.push(`/inventory?tag=${encodeURIComponent(tag)}`)}
            className="pt-1"
          />
        </div>
        <Button
          onClick={() => setShowForm(true)}
          aria-label={t('actions.edit')}
          title={t('actions.edit')}
          className="h-9 w-9 shrink-0 p-0 md:w-auto md:px-4"
        >
          <Pencil className="h-4 w-4 md:mr-2" />
          <span className="hidden md:inline">{t('actions.edit')}</span>
        </Button>
      </div>

      {/* Summary — the context you need while reading the ledger below. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-card px-3 py-2">
          <p className="text-[11px] text-muted-foreground">{t('table.inStock')}</p>
          <p className={`text-lg font-bold ${isLow ? 'text-destructive' : ''}`}>
            {part.trackStock === false
              ? t('table.notTracked')
              : formatQuantity(part.quantity, part.unit)}
            {isLow && (
              <Badge variant="destructive" className="ml-2 px-1.5 py-0 text-[10px]">
                {t('table.low')}
              </Badge>
            )}
          </p>
        </div>
        <div className="rounded-lg border bg-card px-3 py-2">
          <p className="text-[11px] text-muted-foreground">{t('form.minQty')}</p>
          <p className="text-lg font-bold">
            {part.trackStock === false ? '-' : formatQuantity(part.minQuantity, part.unit)}
          </p>
        </div>
        <div className="rounded-lg border bg-card px-3 py-2">
          <p className="text-[11px] text-muted-foreground">{t('table.unitCost')}</p>
          <p className="text-lg font-bold">{formatCurrency(part.unitCost, currencyCode)}</p>
        </div>
        <div className="rounded-lg border bg-card px-3 py-2">
          <p className="text-[11px] text-muted-foreground">{t('table.sellPrice')}</p>
          <p className="text-lg font-bold">{formatCurrency(part.sellPrice, currencyCode)}</p>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">{t('history.title')}</h2>
            <p className="text-sm text-muted-foreground">
              {t('history.description', { name: part.name })}
            </p>
            <InfiniteListCount shown={movements.length} total={list.total} className="mt-1" />
          </div>
          <Select
            value={reason || 'all'}
            onValueChange={(v) => navigate({ reason: v === 'all' ? undefined : v })}
          >
            <SelectTrigger className="h-9 w-full sm:w-[220px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('history.allReasons')}</SelectItem>
              {STOCK_MOVEMENT_REASONS.map((r) => (
                <SelectItem key={r} value={r}>
                  {reasonLabel(r)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Card list (phones + small tablets) */}
        <div className="space-y-2 md:hidden">
          {movements.length === 0 ? (
            <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
              {t('history.empty')}
            </div>
          ) : (
            movements.map((m) => (
              <div key={m.id} className="rounded-lg border bg-card p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    {m.serviceRecordId ? (
                      <Link
                        href={
                          m.vehicleId
                            ? `/vehicles/${m.vehicleId}/service/${m.serviceRecordId}`
                            : `/sales/${m.serviceRecordId}`
                        }
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                      >
                        {m.label}
                        <ArrowUpRight className="h-3 w-3" />
                      </Link>
                    ) : (
                      <p className="font-medium">{m.label ?? '—'}</p>
                    )}
                    {m.vehicle && (
                      <p className="truncate text-xs text-muted-foreground">{m.vehicle}</p>
                    )}
                    {m.note && <p className="text-xs text-muted-foreground">{m.note}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge
                      variant="outline"
                      className={
                        m.delta < 0
                          ? 'border-destructive/40 text-destructive'
                          : 'border-green-500/40 text-green-600'
                      }
                    >
                      {m.delta > 0
                        ? `+${formatQuantity(m.delta, part.unit)}`
                        : formatQuantity(m.delta, part.unit)}
                    </Badge>
                    <span className="font-medium">
                      {formatQuantity(m.quantityAfter, part.unit)}
                    </span>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{m.createdAtLabel}</span>
                  <span>{reasonLabel(m.reason)}</span>
                  {m.userName && <span>{m.userName}</span>}
                </div>
              </div>
            ))
          )}
          {movements.length > 0 && <InfiniteListFooter state={list} />}
        </div>

        {/* Table (md and up) - the rows scroll in their own box, under a header
            that stays put */}
        <div className="hidden overflow-hidden rounded-lg border md:block">
          <Table containerClassName="max-h-[calc(100dvh-12rem)]">
            <TableHeader sticky>
              <TableRow>
                <TableHead>{t('history.when')}</TableHead>
                <TableHead>{t('history.change')}</TableHead>
                <TableHead>{t('history.balance')}</TableHead>
                <TableHead>{t('history.usedOn')}</TableHead>
                <TableHead>{t('history.reason')}</TableHead>
                <TableHead>{t('history.by')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movements.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-32 text-center text-muted-foreground">
                    {t('history.empty')}
                  </TableCell>
                </TableRow>
              ) : (
                movements.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {m.createdAtLabel}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={
                          m.delta < 0
                            ? 'border-destructive/40 text-destructive'
                            : 'border-green-500/40 text-green-600'
                        }
                      >
                        {m.delta > 0
                          ? `+${formatQuantity(m.delta, part.unit)}`
                          : formatQuantity(m.delta, part.unit)}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-medium">
                      {formatQuantity(m.quantityAfter, part.unit)}
                    </TableCell>
                    <TableCell>
                      {m.serviceRecordId ? (
                        <Link
                          href={
                            m.vehicleId
                              ? `/vehicles/${m.vehicleId}/service/${m.serviceRecordId}`
                              : `/sales/${m.serviceRecordId}`
                          }
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          {m.label}
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">{m.label ?? '—'}</span>
                      )}
                      {m.vehicle && (
                        <span className="block text-xs text-muted-foreground">{m.vehicle}</span>
                      )}
                      {m.note && (
                        <span className="block text-xs text-muted-foreground">{m.note}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{reasonLabel(m.reason)}</TableCell>
                    <TableCell className="text-muted-foreground">{m.userName ?? '—'}</TableCell>
                  </TableRow>
                ))
              )}
              {movements.length > 0 && <InfiniteTableFooter state={list} colSpan={6} />}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Same form the list uses for quick edits — one component, two places. */}
      <InventoryPartForm
        key={part.id}
        open={showForm}
        onOpenChange={(open) => {
          setShowForm(open)
          if (!open) router.refresh()
        }}
        part={part}
        markupMultiplier={markupMultiplier}
        unitSystem={unitSystem}
        categories={categories}
        tagSuggestions={tagSuggestions}
      />
    </div>
  )
}
