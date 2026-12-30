'use client'

import { memo, useCallback, useId, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Package, Plus, Trash2 } from 'lucide-react'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { LineTaxToggle } from '@/features/settings/Components/LineTaxToggle'
import { useLineTax } from '@/features/settings/Components/LineTaxContext'
import { partTaxable } from '@/lib/taxable-lines'
import { partLineIssues } from '@/lib/input-limits'
import { LineFieldError, lineFieldInvalidProps } from '@/components/field-errors'
import { cn } from '@/lib/utils'
import { PartCostInput } from '@/features/inventory/Components/PartCostInput'
import { InventoryPickerDialog } from '@/features/vehicles/Components/service-edit/InventoryPickerDialog'
import type { InventoryPartOption } from '@/features/vehicles/Components/service-edit/form-types'
import type { FitVehicle } from '@/features/inventory/Lib/partTags'
import type { QuotePartInput } from './quote-page-types'
import { SortableQuoteLines } from './SortableQuoteLines'
import {
  PartNameSuggestions,
  type PartSuggestion,
} from '@/features/inventory/Components/PartNameSuggestions'
import {
  lineTotal,
  markupFromCostAndPrice,
  parseQuantity,
  type PricingSettings,
  resolvePartPrice,
} from '@/features/inventory/Lib/partPricing'

const QuotePartRow = memo(function QuotePartRow({
  part,
  index,
  currencyCode,
  onUpdate,
  onDelete,
  tPartNumber,
  tCategory,
  tNamePlaceholder,
  tDeleteRow,
  tExcludeFromTotal,
  inventoryParts,
  onSelectSuggestion,
  categoryListId,
  partsPricing,
}: {
  partsPricing: PricingSettings
  /** The datalist of categories the workshop's stock already uses. */
  categoryListId: string
  tCategory: string
  part: QuotePartInput
  index: number
  currencyCode: string
  onUpdate: (
    index: number,
    field: keyof QuotePartInput,
    value: string | number | boolean | null,
    options?: { commit?: boolean }
  ) => void
  onDelete: (index: number) => void
  inventoryParts: PartSuggestion[]
  onSelectSuggestion: (index: number, part: PartSuggestion) => void
  tPartNumber: string
  tNamePlaceholder: string
  tDeleteRow: string
  tExcludeFromTotal: string
}) {
  const formatCurrency = useFormatCurrency()
  const { applies } = useLineTax()
  // Content without a name would be silently dropped on save (name is
  // required); flag it loudly instead
  const nameMissing =
    !part.name.trim() &&
    !!(
      part.partNumber ||
      Number(part.unitCost) > 0 ||
      Number(part.unitPrice) > 0 ||
      Number(part.total) > 0
    )
  // The figures the save would refuse, marked and said under their field as
  // they are typed: the same rules as a work order's lines.
  const issues = partLineIssues(part)
  const rowId = useId()
  const errorId = (field: string) => `${rowId}-${field}-error`
  return (
    <div
      className={`grid grid-cols-2 gap-2 sm:grid-cols-[1fr_2fr_0.6fr_0.9fr_0.7fr_0.9fr_0.9fr_auto] ${part.excluded ? 'line-through opacity-50' : ''}`}
    >
      <div className="flex flex-col gap-1">
        <Input
          placeholder={tPartNumber}
          value={part.partNumber ?? ''}
          onChange={(e) => onUpdate(index, 'partNumber', e.target.value)}
        />
        {/* The category decides which group the line prints under on a sheet
            that groups its parts. A stocked part brings its own; a typed line
            can be given one here. */}
        <Input
          list={categoryListId}
          placeholder={tCategory}
          aria-label={tCategory}
          value={part.category ?? ''}
          onChange={(e) => onUpdate(index, 'category', e.target.value)}
          className="h-7 text-xs"
        />
      </div>
      <div className="relative">
        {/* A textarea, as on the invoice: a part often needs a second line,
            and it grows with what is typed rather than starting tall. */}
        <Textarea
          placeholder={tNamePlaceholder}
          value={part.name}
          onChange={(e) => onUpdate(index, 'name', e.target.value)}
          rows={1}
          aria-invalid={nameMissing}
          className={cn(
            'min-h-9 w-full resize-none',
            nameMissing && 'border-destructive focus-visible:ring-destructive'
          )}
        />
        <PartNameSuggestions
          query={part.name}
          parts={inventoryParts}
          disabled={!!part.inventoryPartId}
          currencyCode={currencyCode}
          defaultMarkupPercent={partsPricing.defaultMarkupPercent}
          markupAppliesToInventory={partsPricing.markupAppliesToInventory}
          markupTiers={partsPricing.markupTiers}
          onSelect={(picked) => onSelectSuggestion(index, picked)}
        />
      </div>
      {/* The unit rides along from the stocked part; shown, not edited. */}
      <div className="flex min-w-0 flex-col gap-1">
        <div className="relative">
          <Input
            type="number"
            min="0"
            step="any"
            value={part.quantity}
            onChange={(e) => onUpdate(index, 'quantity', e.target.value)}
            className={cn(part.unit && 'pr-9')}
            {...lineFieldInvalidProps(errorId('quantity'), issues.quantity)}
            // A line total past the limit has no box of its own to put the cursor in.
            data-line-total-error={issues.total ? '' : undefined}
          />
          {part.unit && (
            <span className="pointer-events-none absolute right-2 top-1/2 max-w-8 -translate-y-1/2 truncate text-xs text-muted-foreground">
              {part.unit}
            </span>
          )}
        </div>
        <LineFieldError id={errorId('quantity')} error={issues.quantity} />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <PartCostInput
          unitCost={part.unitCost}
          costTaxPercent={part.costTaxPercent}
          workshopRate={partsPricing.purchaseTaxPercent}
          onCostChange={(value, options) => onUpdate(index, 'unitCost', value, options)}
          onRateChange={(rate) => onUpdate(index, 'costTaxPercent', rate)}
          invalidProps={lineFieldInvalidProps(errorId('unitCost'), issues.unitCost)}
        />
        <LineFieldError id={errorId('unitCost')} error={issues.unitCost} />
      </div>
      <Input
        type="number"
        min="0"
        step="0.1"
        value={part.markupPercent}
        onChange={(e) => onUpdate(index, 'markupPercent', e.target.value)}
      />
      <div className="flex min-w-0 flex-col gap-1">
        <Input
          type="number"
          min="0"
          step="0.01"
          value={part.unitPrice}
          onChange={(e) => onUpdate(index, 'unitPrice', e.target.value)}
          {...lineFieldInvalidProps(errorId('unitPrice'), issues.unitPrice)}
        />
        <LineFieldError id={errorId('unitPrice')} error={issues.unitPrice} />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        {/* Kept inside its cell however long the figure, in full on hover. */}
        <div
          className={cn(
            'flex h-9 min-w-0 items-center rounded-md bg-muted/50 px-3 text-sm font-medium',
            issues.total && 'text-destructive ring-1 ring-destructive'
          )}
          title={formatCurrency(part.total, currencyCode)}
          aria-describedby={issues.total ? errorId('total') : undefined}
        >
          <span className="truncate">{formatCurrency(part.total, currencyCode)}</span>
        </div>
        <LineFieldError id={errorId('total')} error={issues.total} />
      </div>
      <div className="flex items-center gap-1">
        <LineTaxToggle
          className="h-7 self-center"
          taxable={partTaxable(part, applies)}
          onToggle={() => onUpdate(index, 'taxable', !partTaxable(part, applies))}
        />
        {/* The words go under the box: beside it they would take the width the
            line's total needs. */}
        <div className="flex flex-col">
          <div className="flex items-center gap-1">
            <input
              id={`${rowId}-excluded`}
              type="checkbox"
              checked={part.excluded ?? false}
              onChange={(e) => onUpdate(index, 'excluded', e.target.checked)}
              className="h-4 w-4 rounded border-gray-300"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 text-muted-foreground hover:text-destructive"
              onClick={() => onDelete(index)}
              aria-label={tDeleteRow}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
          <label
            htmlFor={`${rowId}-excluded`}
            className="cursor-pointer whitespace-nowrap text-[11px] leading-none text-muted-foreground"
          >
            {/* An inline block, so the line through a left-out row stops short of it. */}
            <span className="inline-block">{tExcludeFromTotal}</span>
          </label>
        </div>
      </div>
    </div>
  )
})

interface QuotePartsEditorProps {
  partItems: QuotePartInput[]
  currencyCode: string
  partsSubtotal: number
  onUpdate: (
    index: number,
    field: keyof QuotePartInput,
    value: string | number | boolean | null,
    options?: { commit?: boolean }
  ) => void
  onDelete: (index: number) => void
  /** Moves the line at `from` to `to`, as the workshop dragged it. */
  onMove: (from: number, to: number) => void
  onAdd: () => void
  onAddBulk?: (items: QuotePartInput[]) => void
  inventoryParts?: InventoryPartOption[]
  /** The quote's vehicle, so stock tagged for it is listed first. */
  vehicle?: FitVehicle | null
  /** The workshop's parts markup, so stock is priced as on a work order. */
  partsPricing?: PricingSettings
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: (key: string, values?: any) => string
}

const NO_PARTS_PRICING: PricingSettings = {}

export const QuotePartsEditor = memo(function QuotePartsEditor({
  partItems,
  currencyCode,
  partsSubtotal,
  onUpdate,
  onDelete,
  onMove,
  onAdd,
  onAddBulk,
  inventoryParts = [],
  vehicle,
  partsPricing = NO_PARTS_PRICING,
  t,
}: QuotePartsEditorProps) {
  const formatCurrency = useFormatCurrency()
  const [pickerOpen, setPickerOpen] = useState(false)
  const canPickFromStock = inventoryParts.length > 0 && !!onAddBulk
  const categoryListId = useId()
  // The categories the stock already uses, offered as the line is typed, so a
  // free-text part lands in the same group as the stocked ones.
  const categories = useMemo(
    () =>
      [
        ...new Set(inventoryParts.map((p) => p.category?.trim()).filter(Boolean)),
      ].sort() as string[],
    [inventoryParts]
  )

  // Applying a suggestion touches five fields. onUpdate handles one at a time,
  // so call it per field rather than leaving the row half-populated; the
  // inventory link is what makes the job deduct stock on conversion.
  const handleSelectSuggestion = useCallback(
    (index: number, picked: PartSuggestion) => {
      const current = partItems[index]
      // Derive from the row's own quantity so the line still satisfies
      // total === quantity * unitPrice. Defaulting an empty or zero quantity
      // to 1 would bill a total the row's own fields do not add up to.
      const quantity = parseQuantity(current?.quantity)
      const { unitPrice } = resolvePartPrice(picked, partsPricing)
      const unitCost = Number(picked.unitCost) || 0
      onUpdate(index, 'name', picked.name)
      onUpdate(index, 'partNumber', picked.partNumber ?? '')
      onUpdate(index, 'unit', picked.unit ?? null)
      onUpdate(index, 'category', picked.category ?? null)
      // What it was stocked at, with the tax that is in it when known.
      onUpdate(index, 'costTaxPercent', picked.costTaxPercent ?? null)
      onUpdate(index, 'unitCost', unitCost)
      onUpdate(index, 'markupPercent', markupFromCostAndPrice(unitCost, unitPrice))
      onUpdate(index, 'unitPrice', unitPrice)
      onUpdate(index, 'total', lineTotal(quantity, unitPrice))
      onUpdate(index, 'inventoryPartId', picked.id)
    },
    [onUpdate, partItems, partsPricing]
  )

  return (
    <div className="rounded-lg border p-3 space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{t('parts.title')}</h3>
        <div className="flex items-center gap-2">
          {canPickFromStock && (
            <Button type="button" variant="outline" size="sm" onClick={() => setPickerOpen(true)}>
              <Package className="mr-1 h-3.5 w-3.5" /> {t('parts.addFromInventory')}
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={onAdd}>
            <Plus className="mr-1 h-3.5 w-3.5" /> {t('parts.addPart')}
          </Button>
        </div>
      </div>
      {partItems.length > 0 && (
        <>
          <datalist id={categoryListId}>
            {categories.map((category) => (
              <option key={category} value={category} />
            ))}
          </datalist>
          {/* Indented past the drag grip each line starts with. */}
          <div className="hidden grid-cols-[1fr_2fr_0.6fr_0.9fr_0.7fr_0.9fr_0.9fr_auto] gap-2 pl-7 text-xs font-medium text-muted-foreground sm:grid">
            <span>{t('parts.partNumber')}</span>
            <span>{t('parts.name')}</span>
            <span>{t('parts.qty')}</span>
            <span>{t('parts.unitCost')}</span>
            <span>{t('parts.markupPercent')}</span>
            <span>{t('parts.unitPrice')}</span>
            <span>{t('parts.total')}</span>
            <span />
          </div>
          <SortableQuoteLines
            count={partItems.length}
            keyPrefix="part"
            handleLabel={t('parts.reorderRow')}
            onMove={onMove}
            onDelete={onDelete}
            renderLine={(i, deleteLine) => (
              <QuotePartRow
                part={partItems[i]}
                index={i}
                currencyCode={currencyCode}
                onUpdate={onUpdate}
                onDelete={deleteLine}
                inventoryParts={inventoryParts}
                onSelectSuggestion={handleSelectSuggestion}
                tPartNumber={t('parts.partNumber')}
                tCategory={t('parts.category')}
                categoryListId={categoryListId}
                tNamePlaceholder={t('parts.namePlaceholder')}
                tDeleteRow={t('parts.deleteRow')}
                tExcludeFromTotal={t('parts.excludeFromTotal')}
                partsPricing={partsPricing}
              />
            )}
          />
          <button
            type="button"
            className="flex w-full items-center justify-center rounded-md border border-dashed border-muted-foreground/25 py-1.5 text-muted-foreground transition-colors hover:border-muted-foreground/50 hover:text-foreground"
            onClick={onAdd}
          >
            <Plus className="h-4 w-4" />
          </button>
          {partItems.some(
            (p) =>
              !p.name.trim() &&
              (p.partNumber ||
                Number(p.unitCost) > 0 ||
                Number(p.unitPrice) > 0 ||
                Number(p.total) > 0)
          ) && <p className="text-xs text-destructive">{t('parts.nameMissingHint')}</p>}
          <div className="flex justify-end pt-1 text-sm">
            <span className="font-medium">
              {t('parts.subtotal', { amount: formatCurrency(partsSubtotal, currencyCode) })}
            </span>
          </div>
        </>
      )}
      {canPickFromStock && (
        <InventoryPickerDialog
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          inventoryParts={inventoryParts}
          currencyCode={currencyCode}
          vehicle={vehicle}
          defaultMarkupPercent={partsPricing.defaultMarkupPercent}
          markupAppliesToInventory={partsPricing.markupAppliesToInventory}
          markupTiers={partsPricing.markupTiers}
          onSelectPart={(picked) => {
            onAddBulk?.([
              {
                partNumber: picked.partNumber ?? '',
                name: picked.name,
                quantity: picked.quantity,
                unit: picked.unit ?? null,
                category: picked.category ?? null,
                unitCost: Number(picked.unitCost) || 0,
                costTaxPercent: picked.costTaxPercent ?? null,
                markupPercent: Number(picked.markupPercent) || 0,
                unitPrice: picked.unitPrice,
                priceOverridden: picked.priceOverridden ?? false,
                total: lineTotal(picked.quantity, picked.unitPrice),
                excluded: false,
                inventoryPartId: picked.inventoryPartId ?? null,
              },
            ])
          }}
        />
      )}
      {partItems.length === 0 && (
        <button
          type="button"
          className="flex w-full items-center justify-center rounded-md border border-dashed border-muted-foreground/25 py-1.5 text-muted-foreground transition-colors hover:border-muted-foreground/50 hover:text-foreground"
          onClick={onAdd}
        >
          <Plus className="mr-1 h-4 w-4" />
          <span className="text-sm">{t('parts.addPart')}</span>
        </button>
      )}
    </div>
  )
})
