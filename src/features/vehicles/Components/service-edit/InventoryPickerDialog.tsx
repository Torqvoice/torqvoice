'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatQuantity } from '@/lib/format-quantity'
import { useTranslations } from 'next-intl'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Search } from 'lucide-react'
import { useFormatCurrency } from '@/components/currency-settings-context'
import type { ServicePartInput } from '@/features/vehicles/Schema/serviceSchema'
import type { InventoryPartOption } from './form-types'
import {
  isPriceOverridden,
  type MarkupTier,
  resolvePartPrice,
} from '@/features/inventory/Lib/partPricing'
import {
  type FitVehicle,
  fittingTags,
  partMatchesQuery,
  rankByVehicleFit,
  vehicleFitScore,
} from '@/features/inventory/Lib/partTags'
import { PartTagChips } from '@/features/inventory/Components/PartTagChips'

const PAGE_SIZE = 100

interface InventoryPickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  inventoryParts: InventoryPartOption[]
  currencyCode: string
  onSelectPart: (part: ServicePartInput) => void
  /** Default markup % to apply when markupAppliesToInventory is true. */
  defaultMarkupPercent?: number
  /** When true, picked inventory parts use cost + default markup instead of sellPrice. */
  markupAppliesToInventory?: boolean
  /** The workshop's markup matrix, used in place of the default markup when set. */
  markupTiers?: MarkupTier[]
  /** The job's vehicle: parts tagged with its make or model are listed first. */
  vehicle?: FitVehicle | null
}

export function InventoryPickerDialog({
  open,
  onOpenChange,
  inventoryParts,
  currencyCode,
  onSelectPart,
  defaultMarkupPercent = 0,
  markupAppliesToInventory = false,
  markupTiers,
  vehicle,
}: InventoryPickerDialogProps) {
  const formatCurrency = useFormatCurrency()
  const t = useTranslations('service.parts')
  const [search, setSearch] = useState('')
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const listRef = useRef<HTMLDivElement>(null)

  // Ranked once per list and vehicle; the search then keeps that order.
  const ranked = useMemo(() => rankByVehicleFit(inventoryParts, vehicle), [inventoryParts, vehicle])
  const filtered = search ? ranked.filter((p) => partMatchesQuery(p, search)) : ranked
  const vehicleName = [vehicle?.make, vehicle?.model].filter(Boolean).join(' ')
  const anyFits = useMemo(
    () => !!vehicle && inventoryParts.some((p) => vehicleFitScore(p.tags, vehicle) > 0),
    [inventoryParts, vehicle]
  )

  const visible = filtered.slice(0, visibleCount)

  // Reset visible count when search changes or dialog opens
  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
  }, [search, open])

  const handleScroll = useCallback(() => {
    const el = listRef.current
    if (!el) return
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 50) {
      setVisibleCount((prev) => {
        if (prev >= filtered.length) return prev
        return prev + PAGE_SIZE
      })
    }
  }, [filtered.length])

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) setSearch('')
      }}
    >
      <DialogContent className="sm:max-w-2xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('inventoryTitle')}</DialogTitle>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={t('searchInventory')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        {anyFits && vehicleName && (
          <p className="-mt-2 text-xs text-muted-foreground">
            {t('fitsVehicleFirst', { vehicle: vehicleName })}
          </p>
        )}
        <div
          ref={listRef}
          onScroll={handleScroll}
          className="max-h-[60svh] overflow-y-auto space-y-1 sm:max-h-75"
        >
          {visible.map((ip) => (
            <button
              key={ip.id}
              type="button"
              className="w-full text-left rounded-md px-2.5 py-2 hover:bg-accent transition-colors flex items-center justify-between gap-4 sm:py-1.5"
              onClick={() => {
                // When markup-applies-to-inventory is enabled, recompute the sell price
                // from cost + default markup. Otherwise fall back to the inventory's
                // own sellPrice (which has its own separate markup system).
                const { unitPrice: price, markupPercent } = resolvePartPrice(ip, {
                  defaultMarkupPercent,
                  markupAppliesToInventory,
                  markupTiers,
                })
                onSelectPart({
                  partNumber: ip.partNumber || '',
                  name: ip.name,
                  quantity: 1,
                  unit: ip.unit ?? null,
                  category: ip.category ?? null,
                  unitPrice: price,
                  total: price,
                  unitCost: ip.unitCost,
                  costTaxPercent: ip.costTaxPercent ?? null,
                  markupPercent,
                  // The markup is held to one decimal, so a sell price can sit
                  // a cent off cost plus markup. It is the part's own price,
                  // and a later cost edit must keep it rather than reprice it.
                  priceOverridden: isPriceOverridden({
                    unitCost: ip.unitCost,
                    markupPercent,
                    unitPrice: price,
                  }),
                  inventoryPartId: ip.id,
                })
                onOpenChange(false)
              }}
            >
              <div className="min-w-0">
                {/* On a phone the name has the first line to itself; beside its
                    number and category there was nothing left of it. */}
                <div className="flex flex-wrap items-center gap-x-2 sm:flex-nowrap">
                  <span className="basis-full text-sm font-medium sm:basis-auto sm:truncate">
                    {ip.name}
                  </span>
                  {ip.partNumber && (
                    <span className="text-xs font-mono text-muted-foreground shrink-0">
                      {ip.partNumber}
                    </span>
                  )}
                  {ip.barcode && (
                    <span className="text-xs font-mono text-muted-foreground shrink-0">
                      {ip.barcode}
                    </span>
                  )}
                  {ip.category && (
                    <span className="text-xs text-muted-foreground shrink-0">{ip.category}</span>
                  )}
                </div>
                {ip.description && (
                  <p className="text-xs text-muted-foreground truncate">{ip.description}</p>
                )}
                {ip.tags && ip.tags.length > 0 && (
                  <PartTagChips
                    tags={ip.tags}
                    highlight={fittingTags(ip.tags, vehicle)}
                    className="mt-1"
                  />
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-x-3 gap-y-0.5 text-xs text-muted-foreground sm:flex-row sm:items-center">
                {ip.sellPrice > 0 ? (
                  <>
                    <span className="font-medium text-foreground">
                      {formatCurrency(ip.sellPrice, currencyCode)}
                    </span>
                    <span className="hidden line-through sm:inline">
                      {formatCurrency(ip.unitCost, currencyCode)}
                    </span>
                  </>
                ) : (
                  <span>{formatCurrency(ip.unitCost, currencyCode)}</span>
                )}
                {ip.trackStock === false ? null : ip.quantity > 0 ? (
                  <span>{t('inStock', { quantity: formatQuantity(ip.quantity, ip.unit) })}</span>
                ) : ip.quantity === 0 ? (
                  <span className="font-medium text-amber-600 dark:text-amber-500">
                    {t('outOfStock')}
                  </span>
                ) : (
                  <span className="font-medium text-red-600 dark:text-red-500">
                    {t('onBackorder', { count: Math.abs(ip.quantity) })}
                  </span>
                )}
              </div>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('noInventory')}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
