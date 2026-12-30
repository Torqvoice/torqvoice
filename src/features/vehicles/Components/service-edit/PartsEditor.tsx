'use client'

import { memo, useRef, useCallback, useState, useEffect, useId, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Layers, Package, Percent, Plus, ReceiptText, ScanBarcode, Trash2 } from 'lucide-react'
import { IconActionButton } from '@/components/icon-action-button'
import { FieldRow } from '@/components/line-item-field'
import { cn } from '@/lib/utils'
import { LineDragHandle } from '@/components/line-drag-handle'
import { AppCard } from '@/components/app-card'
import { useModernWorkOrder } from '@/components/work-order-layout-context'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { useTranslations } from 'next-intl'
import type { ServicePartInput } from '@/features/vehicles/Schema/serviceSchema'
import { partRowHasContent } from '@/features/vehicles/Lib/validateServiceForm'
import { partLineIssues } from '@/lib/input-limits'
import { LineFieldError, lineFieldInvalidProps } from '@/components/field-errors'
import { emptyPart } from './form-types'
import { PartCostInput } from '@/features/inventory/Components/PartCostInput'
import { LineTaxToggle } from '@/features/settings/Components/LineTaxToggle'
import { useLineTax } from '@/features/settings/Components/LineTaxContext'
import { partTaxable } from '@/lib/taxable-lines'
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import {
  PartNameSuggestions,
  type PartSuggestion,
} from '@/features/inventory/Components/PartNameSuggestions'
import {
  isPriceOverridden,
  lineTotal,
  type MarkupTier,
  markupPercentForCost,
  NO_MARKUP_TIERS,
  priceFromCostAndMarkup,
  resolvePartPrice,
} from '@/features/inventory/Lib/partPricing'

interface PartsEditorProps {
  partItems: ServicePartInput[]
  setPartItems: React.Dispatch<React.SetStateAction<ServicePartInput[]>>
  updatePart: (
    index: number,
    field: keyof ServicePartInput,
    value: string | number,
    options?: { commit?: boolean }
  ) => void
  partsSubtotal: number
  currencyCode: string
  hasInventory: boolean
  /** Stocked parts, used for the inline name suggestions. */
  inventoryParts?: PartSuggestion[]
  onOpenInventory: () => void
  onScanBarcode?: () => void
  /** Reads a supplier's invoice into lines; left out while AI is off. */
  onScanInvoice?: () => void
  /** Default markup % applied to new manually-added rows. Hidden from customers. */
  defaultMarkupPercent?: number
  /** When true, the bulk "Apply markup" button affects inventory-sourced rows too. */
  markupAppliesToInventory?: boolean
  /** The workshop's markup matrix; when it has bands it replaces the default markup. */
  markupTiers?: MarkupTier[]
  /** The workshop's purchase tax; new lines add it to the net price typed. */
  purchaseTaxPercent?: number | null
}

const NO_INVENTORY: PartSuggestion[] = []

// Stable, so the drag context keeps its identity between renders and a row
// that did not change is not drawn again.
const POINTER_SENSOR_OPTIONS = { activationConstraint: { distance: 5 } }
const KEYBOARD_SENSOR_OPTIONS = { coordinateGetter: sortableKeyboardCoordinates }

/**
 * Memoized: typing in one line used to draw every line of the job again. A
 * row is drawn again only when its own line, or its place in the list, changes,
 * which is why the handlers take the index instead of closing over it.
 */
const SortablePartRow = memo(function SortablePartRow({
  id,
  part,
  index,
  updatePart,
  onDelete,
  onToggleTax,
  currencyCode,
  dragEnabled,
  inventoryParts,
  onSelectSuggestion,
  defaultMarkupPercent,
  markupAppliesToInventory,
  markupTiers,
  purchaseTaxPercent,
  onSetCostTax,
  categoryListId,
}: {
  purchaseTaxPercent: number | null
  /** Sets the purchase tax on one line; its cost follows in the same edit. */
  onSetCostTax: (index: number, rate: number | null) => void
  id: string
  part: ServicePartInput
  index: number
  /** The datalist of categories the workshop's stock already uses. */
  categoryListId: string
  updatePart: (
    index: number,
    field: keyof ServicePartInput,
    value: string | number,
    options?: { commit?: boolean }
  ) => void
  onDelete: (index: number) => void
  /** Flips whether the job's tax is charged on this line. */
  onToggleTax: (index: number) => void
  currencyCode: string
  inventoryParts: PartSuggestion[]
  onSelectSuggestion: (index: number, part: PartSuggestion) => void
  defaultMarkupPercent: number
  markupAppliesToInventory: boolean
  markupTiers: MarkupTier[]
  dragEnabled: boolean
}) {
  // Read here, not handed down: a prop has to keep its identity for the row
  // to be left alone, and nothing promises that of a translator.
  const t = useTranslations('service.parts')
  const formatCurrency = useFormatCurrency()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  })

  const style = dragEnabled
    ? {
        transform: CSS.Transform.toString(transform),
        transition,
      }
    : undefined

  // Same rule the save refuses on, so the red border and the refusal can
  // never disagree about which rows are a problem.
  const nameMissing = partRowHasContent(part) && !part.name.trim()
  // The figures the save would refuse (a quantity of a billion, a priced part
  // at zero), each marked and said under its own field as it is typed.
  const issues = partLineIssues(part)
  const errorId = (field: string) => `${id}-${field}-error`
  const { applies } = useLineTax()

  return (
    <div
      ref={dragEnabled ? setNodeRef : undefined}
      style={style}
      className={cn(
        // Stacked card while the editor is narrow, one table row once its
        // container is wide enough to hold every column at a usable size
        'grid grid-cols-[auto_1fr] gap-2 rounded-lg border p-2',
        '@2xl:grid-cols-[auto_1fr_2fr_0.6fr_0.9fr_0.9fr_0.9fr_0.9fr_auto] @2xl:rounded-none @2xl:border-0 @2xl:p-0',
        isDragging && dragEnabled && 'z-10 opacity-75'
      )}
    >
      <LineDragHandle {...(dragEnabled ? { ...attributes, ...listeners } : {})} />
      <div className="flex min-w-0 flex-col gap-2 @2xl:contents">
        <FieldRow label={t('partNumber')}>
          <div className="flex w-full flex-col gap-1">
            <Input
              placeholder={t('partNumber')}
              value={part.partNumber ?? ''}
              onChange={(e) => updatePart(index, 'partNumber', e.target.value)}
            />
            {/* The category decides which group the line prints under on a
                sheet that groups its parts. A stocked part brings its own;
                a typed line can be given one here. */}
            <Input
              list={categoryListId}
              placeholder={t('category')}
              aria-label={t('category')}
              value={part.category ?? ''}
              onChange={(e) => updatePart(index, 'category', e.target.value)}
              className="h-7 text-xs"
            />
          </div>
        </FieldRow>
        {/* The name identifies the row, so it leads the stacked card even
            though the part number comes first in the desktop grid */}
        <FieldRow label={t('name')} className="order-first @2xl:order-none">
          <div className="flex w-full items-start gap-2 self-start">
            <div className="relative min-w-0 flex-1">
              <Textarea
                placeholder={t('namePlaceholder')}
                value={part.name}
                onChange={(e) => updatePart(index, 'name', e.target.value)}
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
                defaultMarkupPercent={defaultMarkupPercent}
                markupAppliesToInventory={markupAppliesToInventory}
                markupTiers={markupTiers}
                onSelect={(picked) => onSelectSuggestion(index, picked)}
              />
            </div>
            <LineTaxToggle
              taxable={partTaxable(part, applies)}
              onToggle={() => onToggleTax(index)}
            />
          </div>
        </FieldRow>
        <FieldRow label={t('qty')}>
          {/* The unit is a property of the stocked part, snapshotted at pick
              time, so it renders as a suffix rather than an editable field. */}
          <div className="flex w-full min-w-0 flex-col gap-1 self-start">
            <div className="relative w-full">
              <Input
                type="number"
                min="0"
                step="any"
                value={part.quantity}
                onChange={(e) => updatePart(index, 'quantity', e.target.value)}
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
        </FieldRow>
        <FieldRow label={t('unitCost')} hint={t('unitCostHint')}>
          <div className="flex w-full min-w-0 flex-col gap-1 self-start">
            <PartCostInput
              placeholder={t('unitCost')}
              title={t('unitCostHint')}
              unitCost={part.unitCost ?? 0}
              costTaxPercent={part.costTaxPercent}
              workshopRate={purchaseTaxPercent}
              onCostChange={(value, options) => updatePart(index, 'unitCost', value, options)}
              onRateChange={(rate) => onSetCostTax(index, rate)}
              invalidProps={lineFieldInvalidProps(errorId('unitCost'), issues.unitCost)}
            />
            <LineFieldError id={errorId('unitCost')} error={issues.unitCost} />
          </div>
        </FieldRow>
        <FieldRow label={t('markupPercent')} hint={t('markupPercentHint')}>
          <div className="relative w-full self-start">
            <Input
              type="number"
              min="0"
              step="0.1"
              placeholder={t('markupPercent')}
              title={part.markupFollowsTiers ? t('markupFromMatrix') : t('markupPercentHint')}
              value={part.markupPercent ?? 0}
              onChange={(e) => updatePart(index, 'markupPercent', e.target.value)}
              // No spinner: beside the % sign it left room for two digits, and
              // a markup of 95.3% read as "9".
              className="pr-6 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            {/* The column has room for the digits and one mark, so a line
                priced by the matrix says so with its mark rather than a tag. */}
            {part.markupFollowsTiers ? (
              <Layers
                aria-label={t('markupFromMatrix')}
                className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-primary"
              />
            ) : (
              <Percent className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
            )}
          </div>
        </FieldRow>
        <FieldRow label={t('unitPrice')}>
          <div className="flex w-full min-w-0 flex-col gap-1 self-start">
            <Input
              type="number"
              min="0"
              step="0.01"
              value={part.unitPrice}
              onChange={(e) => updatePart(index, 'unitPrice', e.target.value)}
              {...lineFieldInvalidProps(errorId('unitPrice'), issues.unitPrice)}
            />
            <LineFieldError id={errorId('unitPrice')} error={issues.unitPrice} />
          </div>
        </FieldRow>
        <div className="flex items-center gap-2 @2xl:contents">
          <span className="w-24 shrink-0 text-xs text-muted-foreground @2xl:hidden">
            {t('total')}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1 self-start">
            {/* A figure past every limit is still drawn in full on hover,
                but kept inside its cell rather than across the next one. */}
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
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
            onClick={() => onDelete(index)}
            aria-label={t('deleteRow')}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
})

export function PartsEditor({
  partItems,
  setPartItems,
  updatePart,
  partsSubtotal,
  currencyCode,
  hasInventory,
  inventoryParts = NO_INVENTORY,
  onOpenInventory,
  onScanBarcode,
  onScanInvoice,
  defaultMarkupPercent = 0,
  markupAppliesToInventory = false,
  markupTiers = NO_MARKUP_TIERS,
  purchaseTaxPercent = null,
}: PartsEditorProps) {
  const formatCurrency = useFormatCurrency()
  const t = useTranslations('service.parts')
  const tInvoice = useTranslations('inventory.supplierInvoice')
  const modern = useModernWorkOrder()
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
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const keyCounterRef = useRef(0)

  // Applying a suggestion sets name, number, cost, price and the stock link
  // together. Doing it in one setPartItems pass keeps the row consistent and
  // avoids five renders; the inventoryPartId is what makes the job deduct
  // stock when it is saved.
  const handleSelectSuggestion = useCallback(
    (index: number, picked: PartSuggestion) => {
      setPartItems((prev) =>
        prev.map((row, i) => {
          if (i !== index) return row
          // Same pricing rule as the inventory picker, so a part costs the
          // same however it was added to the line.
          const { unitPrice, markupPercent } = resolvePartPrice(picked, {
            defaultMarkupPercent,
            markupAppliesToInventory,
            markupTiers,
          })
          return {
            ...row,
            name: picked.name,
            partNumber: picked.partNumber ?? '',
            unit: picked.unit ?? null,
            category: picked.category ?? null,
            unitCost: picked.unitCost,
            // What it was stocked at, with the tax that is in it when known.
            costTaxPercent: picked.costTaxPercent ?? null,
            unitPrice,
            markupPercent,
            priceOverridden: isPriceOverridden({
              unitCost: picked.unitCost,
              markupPercent,
              unitPrice,
            }),
            // Derived from the row's own quantity, so the line still satisfies
            // total === quantity * unitPrice. Defaulting an empty or zero
            // quantity to 1 would bill a total its fields do not add up to.
            total: lineTotal(row.quantity, unitPrice),
            inventoryPartId: picked.id,
            // Priced from stock now, so a later cost edit keeps its markup.
            markupFollowsTiers: false,
          }
        })
      )
    },
    [setPartItems, defaultMarkupPercent, markupAppliesToInventory, markupTiers]
  )
  const keysRef = useRef<string[]>([])

  // Keep keys array in sync with items length
  while (keysRef.current.length < partItems.length) {
    keysRef.current.push(`part-${keyCounterRef.current++}`)
  }
  if (keysRef.current.length > partItems.length) {
    keysRef.current = keysRef.current.slice(0, partItems.length)
  }

  const sensors = useSensors(
    useSensor(PointerSensor, POINTER_SENSOR_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR_OPTIONS)
  )

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event
      if (!over || active.id === over.id) return
      const oldIndex = keysRef.current.indexOf(active.id as string)
      const newIndex = keysRef.current.indexOf(over.id as string)
      if (oldIndex === -1 || newIndex === -1) return
      keysRef.current = arrayMove(keysRef.current, oldIndex, newIndex)
      setPartItems((prev) => arrayMove(prev, oldIndex, newIndex))
    },
    [setPartItems]
  )

  const addPartAtStart = useCallback(() => {
    const key = `part-${keyCounterRef.current++}`
    keysRef.current = [key, ...keysRef.current]
    setPartItems((prev) => [
      emptyPart(defaultMarkupPercent, markupTiers, purchaseTaxPercent),
      ...prev,
    ])
  }, [setPartItems, defaultMarkupPercent, markupTiers, purchaseTaxPercent])

  const addPartAtEnd = useCallback(() => {
    const key = `part-${keyCounterRef.current++}`
    keysRef.current = [...keysRef.current, key]
    setPartItems((prev) => [
      ...prev,
      emptyPart(defaultMarkupPercent, markupTiers, purchaseTaxPercent),
    ])
  }, [setPartItems, defaultMarkupPercent, markupTiers, purchaseTaxPercent])

  // A line that has not chosen follows the workshop's rule for parts, so the
  // flip starts from what the line is taken as now.
  const { applies: taxApplies } = useLineTax()
  const togglePartTax = useCallback(
    (index: number) => {
      setPartItems((prev) =>
        prev.map((row, j) =>
          j === index ? { ...row, taxable: !partTaxable(row, taxApplies) } : row
        )
      )
    },
    [setPartItems, taxApplies]
  )

  const setCostTax = useCallback(
    (index: number, rate: number | null) => {
      setPartItems((prev) =>
        prev.map((row, j) => (j === index ? { ...row, costTaxPercent: rate } : row))
      )
    },
    [setPartItems]
  )

  const deletePart = useCallback(
    (index: number) => {
      keysRef.current = keysRef.current.filter((_, j) => j !== index)
      setPartItems((prev) => prev.filter((_, j) => j !== index))
    },
    [setPartItems]
  )

  /**
   * Whether "Apply markup" prices this row: one with a cost, sold at that
   * cost. A row with any other price has one somebody chose, and once it is
   * saved only its markup tells (150 typed over a cost of 100 comes back as a
   * markup of 50%), so every row that has a markup is left alone. Stock parts
   * are priced by the workshop's markup only when `markupAppliesToInventory`.
   */
  const lacksMarkup = useCallback(
    (p: ServicePartInput) =>
      (markupAppliesToInventory || !p.inventoryPartId) &&
      Number(p.unitCost) > 0 &&
      !p.priceOverridden &&
      !Number(p.markupPercent),
    [markupAppliesToInventory]
  )

  /**
   * Apply the workshop's markup to the rows that have none: the default
   * markup %, or under a matrix the band each row's own cost falls in.
   * Recomputes unitPrice = unitCost * (1 + markup/100) and total = qty * unitPrice.
   * Customer never sees cost or markup — only unitPrice/total.
   */
  const usesMatrix = markupTiers.length > 0
  const applyMarkupToAll = useCallback(() => {
    setPartItems((prev) =>
      prev.map((p) => {
        if (!lacksMarkup(p)) return p
        const markupPercent = markupPercentForCost(p.unitCost, {
          defaultMarkupPercent,
          markupTiers,
        })
        const unitPrice = priceFromCostAndMarkup(p.unitCost, markupPercent)
        return {
          ...p,
          markupPercent,
          unitPrice,
          total: lineTotal(p.quantity, unitPrice),
          priceOverridden: false,
          markupFollowsTiers: markupTiers.length > 0,
        }
      })
    )
  }, [setPartItems, defaultMarkupPercent, markupTiers, lacksMarkup])

  const actions = (
    <div className="flex gap-1.5">
      {(usesMatrix || defaultMarkupPercent > 0) && partItems.some(lacksMarkup) && (
        <IconActionButton
          label={
            usesMatrix
              ? t('applyMarkupMatrix')
              : t('applyMarkup', { percent: defaultMarkupPercent })
          }
          tooltip={
            usesMatrix
              ? t('applyMarkupMatrixHint')
              : t('applyMarkupHint', { percent: defaultMarkupPercent })
          }
          icon={Percent}
          onClick={applyMarkupToAll}
        />
      )}
      {hasInventory && (
        <IconActionButton label={t('fromInventory')} icon={Package} onClick={onOpenInventory} />
      )}
      {onScanBarcode && (
        <IconActionButton label={t('scanBarcode')} icon={ScanBarcode} onClick={onScanBarcode} />
      )}
      {onScanInvoice && (
        <IconActionButton label={tInvoice('button')} icon={ReceiptText} onClick={onScanInvoice} />
      )}
      <IconActionButton label={t('addPart')} icon={Plus} onClick={addPartAtStart} />
    </div>
  )

  const body = (
    <>
      {partItems.length > 0 && (
        <>
          <datalist id={categoryListId}>
            {categories.map((category) => (
              <option key={category} value={category} />
            ))}
          </datalist>
          <div className="hidden grid-cols-[auto_1fr_2fr_0.6fr_0.9fr_0.9fr_0.9fr_0.9fr_auto] gap-2 text-xs font-medium text-muted-foreground @2xl:grid">
            <span className="w-6" />
            <span>{t('partNumber')}</span>
            <span>{t('name')}</span>
            <span>{t('qty')}</span>
            <span title={t('unitCostHint')}>{t('unitCost')}</span>
            <span title={t('markupPercentHint')}>{t('markupPercent')}</span>
            <span>{t('unitPrice')}</span>
            <span>{t('total')}</span>
            <span />
          </div>
          {mounted ? (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext items={keysRef.current} strategy={verticalListSortingStrategy}>
                {partItems.map((part, i) => (
                  <SortablePartRow
                    key={keysRef.current[i]}
                    id={keysRef.current[i]}
                    categoryListId={categoryListId}
                    part={part}
                    index={i}
                    updatePart={updatePart}
                    onDelete={deletePart}
                    onToggleTax={togglePartTax}
                    currencyCode={currencyCode}
                    dragEnabled
                    inventoryParts={inventoryParts}
                    onSelectSuggestion={handleSelectSuggestion}
                    defaultMarkupPercent={defaultMarkupPercent}
                    markupAppliesToInventory={markupAppliesToInventory}
                    markupTiers={markupTiers}
                    purchaseTaxPercent={purchaseTaxPercent}
                    onSetCostTax={setCostTax}
                  />
                ))}
              </SortableContext>
            </DndContext>
          ) : (
            partItems.map((part, i) => (
              <SortablePartRow
                categoryListId={categoryListId}
                key={keysRef.current[i]}
                id={keysRef.current[i]}
                part={part}
                index={i}
                updatePart={updatePart}
                onDelete={deletePart}
                onToggleTax={togglePartTax}
                currencyCode={currencyCode}
                dragEnabled={false}
                inventoryParts={inventoryParts}
                onSelectSuggestion={handleSelectSuggestion}
                defaultMarkupPercent={defaultMarkupPercent}
                markupAppliesToInventory={markupAppliesToInventory}
                markupTiers={markupTiers}
                purchaseTaxPercent={purchaseTaxPercent}
                onSetCostTax={setCostTax}
              />
            ))
          )}
          <button
            type="button"
            className="flex w-full items-center justify-center rounded-md border border-dashed border-muted-foreground/25 py-1.5 text-muted-foreground transition-colors hover:border-muted-foreground/50 hover:text-foreground"
            onClick={addPartAtEnd}
          >
            <Plus className="h-4 w-4" />
          </button>
          {partItems.some((p) => !p.name.trim() && partRowHasContent(p)) && (
            <p className="text-xs text-destructive">{t('nameMissingHint')}</p>
          )}
          <div className="flex justify-end pt-1 text-sm">
            <span className="font-medium">
              {t('subtotal', { amount: formatCurrency(partsSubtotal, currencyCode) })}
            </span>
          </div>
        </>
      )}

      {partItems.length === 0 && (
        <div className="flex gap-2">
          {/* Said in words here: on a phone the button above is only a box. */}
          {hasInventory && (
            <button
              type="button"
              className="flex flex-1 items-center justify-center rounded-md border border-dashed border-muted-foreground/25 py-1.5 text-muted-foreground transition-colors hover:border-muted-foreground/50 hover:text-foreground"
              onClick={onOpenInventory}
            >
              <Package className="mr-1 h-4 w-4" />
              <span className="text-sm">{t('fromInventory')}</span>
            </button>
          )}
          <button
            type="button"
            className="flex flex-1 items-center justify-center rounded-md border border-dashed border-muted-foreground/25 py-1.5 text-muted-foreground transition-colors hover:border-muted-foreground/50 hover:text-foreground"
            onClick={addPartAtEnd}
          >
            <Plus className="mr-1 h-4 w-4" />
            <span className="text-sm">{t('addPart')}</span>
          </button>
        </div>
      )}
    </>
  )

  if (modern) {
    return (
      <AppCard
        icon={Package}
        title={t('title')}
        badge={partItems.length || undefined}
        action={actions}
        // The name suggestions drop below their row, past the card's edge on
        // the last one; the sheen keeps the corners the card no longer clips.
        className="@container overflow-visible before:rounded-lg after:rounded-lg"
        contentClassName="space-y-2 px-3"
      >
        {body}
      </AppCard>
    )
  }

  return (
    // The details view splits into two resizable columns, so this editor can
    // be narrower on a wide screen than it is on a phone. It sizes itself off
    // its own container rather than the viewport.
    <div className="@container space-y-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t('title')}</h3>
        {actions}
      </div>
      {body}
    </div>
  )
}
