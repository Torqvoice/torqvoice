'use client'

import { memo, useId } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Layers, Plus, Trash2, Wrench } from 'lucide-react'
import { useFormatCurrency } from '@/components/currency-settings-context'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { CustomerRateNote } from '@/features/customers/Components/CustomerRateNote'
import type { QuoteLaborInput } from './quote-page-types'
import { SortableQuoteLines } from './SortableQuoteLines'
import { isShopFeeLine } from '@/features/settings/Lib/shopFee'
import { ShopFeeTag, useShopFeeLocked } from '@/features/settings/Components/ShopFeeTag'
import { FieldRow } from '@/components/line-item-field'
import { QuoteLineCounts } from './QuoteLineCounts'
import { LineTaxToggle } from '@/features/settings/Components/LineTaxToggle'
import { useLineTax } from '@/features/settings/Components/LineTaxContext'
import { laborTaxable } from '@/lib/taxable-lines'
import { laborLineIssues } from '@/lib/input-limits'
import { laborRowHasContent } from '@/features/vehicles/Lib/validateServiceForm'
import { cn } from '@/lib/utils'
import { LineFieldError, lineFieldInvalidProps } from '@/components/field-errors'
import { LaborGuideButton } from '@/features/vehicles/Components/labor-guide/LaborGuideButton'
import type { LaborGuideJob } from '@/features/vehicles/Components/labor-guide/LaborGuideDialog'
import type { LaborGuideStock } from '@/features/vehicles/Components/labor-guide/FluidPartButton'
import type { FluidPartLine } from '@/features/integrations/Lib/fluid-stock'

/** Hours or a price with nothing said about them, which no quote can show. */
const descriptionMissing = (labor: QuoteLaborInput) =>
  laborRowHasContent(labor) && !labor.description.trim()

const QuoteLaborRow = memo(function QuoteLaborRow({
  labor,
  index,
  currencyCode,
  onUpdate,
  onDelete,
  tDescriptionPlaceholder,
  tHourlyTag,
  tServiceTag,
  tHourlyHint,
  tServiceHint,
  tQty,
  tHours,
  tRate,
  tTotal,
  tDeleteRow,
}: {
  labor: QuoteLaborInput
  index: number
  currencyCode: string
  onUpdate: (index: number, field: keyof QuoteLaborInput, value: string | number | boolean) => void
  onDelete: (index: number) => void
  tDescriptionPlaceholder: string
  tHourlyTag: string
  tServiceTag: string
  /** Each describes its own mode and says a click switches; shown on that mode's tag. */
  tHourlyHint: string
  tServiceHint: string
  tQty: string
  tHours: string
  tRate: string
  tTotal: string
  tDeleteRow: string
}) {
  const isService = labor.pricingType === 'service'
  const isFee = isShopFeeLine(labor)
  const feeLocked = useShopFeeLocked()
  const formatCurrency = useFormatCurrency()
  const { applies } = useLineTax()
  // Hours, a rate or a line total the save would refuse, said under the field.
  const issues = laborLineIssues(labor)
  const rowId = useId()
  const errorId = (field: string) => `${rowId}-${field}-error`
  return (
    <div
      className={cn(
        // As on the work order: a card with every box named while the editor is
        // narrow, one table row once there is room for all the columns.
        'flex flex-col gap-2 rounded-lg border p-2',
        '@2xl:grid @2xl:grid-cols-[2fr_1fr_1fr_1fr_auto] @2xl:rounded-none @2xl:border-0 @2xl:p-0',
        labor.excluded && 'line-through opacity-50'
      )}
    >
      <div className="flex gap-2 self-start @2xl:w-full">
        <Textarea
          placeholder={tDescriptionPlaceholder}
          value={labor.description}
          onChange={(e) => onUpdate(index, 'description', e.target.value)}
          rows={1}
          aria-invalid={descriptionMissing(labor)}
          className={cn(
            'min-h-9 flex-1 resize-none',
            descriptionMissing(labor) && 'border-destructive focus-visible:ring-destructive'
          )}
        />
        {isFee ? (
          <ShopFeeTag />
        ) : (
          <button
            type="button"
            className={`shrink-0 rounded-md border px-2 text-[10px] font-medium transition-all ${
              isService
                ? 'border-blue-500/30 bg-blue-500/10 text-blue-600 hover:bg-blue-500/20 hover:border-blue-500/50'
                : 'border-muted text-muted-foreground hover:bg-muted hover:text-foreground hover:border-foreground/20'
            }`}
            onClick={() => onUpdate(index, 'pricingType', isService ? 'hourly' : 'service')}
            title={isService ? tServiceHint : tHourlyHint}
          >
            {isService ? tServiceTag : tHourlyTag}
          </button>
        )}
      </div>
      <FieldRow label={isService || isFee ? tQty : tHours}>
        <div className="flex w-full min-w-0 flex-col gap-1 self-start">
          <Input
            type="number"
            min="0"
            step={isService || isFee ? '1' : 'any'}
            placeholder={isService || isFee ? tQty : tHours}
            value={labor.hours}
            disabled={isFee}
            onChange={(e) => onUpdate(index, 'hours', e.target.value)}
            {...lineFieldInvalidProps(errorId('hours'), issues.hours)}
            // A line total past the limit has no box of its own to put the cursor in.
            data-line-total-error={issues.total ? '' : undefined}
          />
          <LineFieldError id={errorId('hours')} error={issues.hours} />
        </div>
      </FieldRow>
      <FieldRow label={tRate}>
        <div className="flex w-full min-w-0 flex-col gap-1 self-start">
          <Input
            type="number"
            min="0"
            step="0.01"
            value={labor.rate}
            disabled={isFee && feeLocked}
            onChange={(e) => onUpdate(index, 'rate', e.target.value)}
            {...lineFieldInvalidProps(errorId('rate'), issues.rate)}
          />
          <LineFieldError id={errorId('rate')} error={issues.rate} />
        </div>
      </FieldRow>
      <FieldRow label={tTotal}>
        <div className="flex w-full min-w-0 flex-col gap-1 self-start">
          {/* Kept inside its cell however long the figure, in full on hover. */}
          <div
            className={cn(
              'flex h-9 min-w-0 items-center rounded-md bg-muted/50 px-3 text-sm font-medium',
              issues.total && 'text-destructive ring-1 ring-destructive'
            )}
            title={formatCurrency(labor.total, currencyCode)}
            aria-describedby={issues.total ? errorId('total') : undefined}
          >
            <span className="truncate">{formatCurrency(labor.total, currencyCode)}</span>
          </div>
          <LineFieldError id={errorId('total')} error={issues.total} />
        </div>
      </FieldRow>
      <div className="flex items-center justify-end gap-1 @2xl:h-9 @2xl:justify-start">
        <LineTaxToggle
          className="h-7 self-center"
          taxable={laborTaxable(labor, applies)}
          onToggle={() => onUpdate(index, 'taxable', !laborTaxable(labor, applies))}
        />
        <QuoteLineCounts
          excluded={labor.excluded ?? false}
          onChange={(excluded) => onUpdate(index, 'excluded', excluded)}
        />
        <Tooltip>
          <TooltipTrigger asChild>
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
          </TooltipTrigger>
          <TooltipContent>{tDeleteRow}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
})

interface QuoteLaborEditorProps {
  laborItems: QuoteLaborInput[]
  currencyCode: string
  cs: string
  laborSubtotal: number
  /** The quote's customer, named when they have an hourly rate of their own. */
  customer?: { name: string; laborRate?: number | null } | null
  onUpdate: (index: number, field: keyof QuoteLaborInput, value: string | number | boolean) => void
  onDelete: (index: number) => void
  /** Moves the line at `from` to `to`, as the workshop dragged it. */
  onMove: (from: number, to: number) => void
  onAdd: () => void
  onAddService?: () => void
  hasPresets?: boolean
  onOpenPresets?: () => void
  /** The quote's vehicle, for the labor guide; none until one is picked. */
  vehicleId?: string | null
  onAddGuideJob?: (job: LaborGuideJob) => void
  /** Adds a fluid from the labor guide to the quote's parts. */
  onAddGuidePart?: (line: FluidPartLine) => void
  /** The workshop's stock, for the labor guide to match fluids against. */
  guideStock?: LaborGuideStock
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: (key: string, values?: any) => string
}

export const QuoteLaborEditor = memo(function QuoteLaborEditor({
  laborItems,
  currencyCode,
  cs,
  laborSubtotal,
  customer,
  onUpdate,
  onDelete,
  onMove,
  onAdd,
  onAddService,
  hasPresets,
  onOpenPresets,
  vehicleId,
  onAddGuideJob,
  onAddGuidePart,
  guideStock,
  t,
}: QuoteLaborEditorProps) {
  const formatCurrency = useFormatCurrency()
  // Said in the work order's own words.
  const tService = useTranslations('service.labor')
  return (
    <TooltipProvider>
      <div className="@container space-y-2 rounded-lg border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('labor.title')}</h3>
          <div className="flex flex-wrap gap-2">
            {hasPresets && onOpenPresets && (
              <Button type="button" variant="outline" size="sm" onClick={onOpenPresets}>
                <Layers className="mr-1 h-3.5 w-3.5" />
                {t('labor.fromPresets')}
              </Button>
            )}
            {vehicleId && onAddGuideJob && (
              <LaborGuideButton
                vehicleId={vehicleId}
                onAdd={onAddGuideJob}
                onAddPart={onAddGuidePart}
                stock={guideStock}
                labelled
              />
            )}
            <Button type="button" variant="outline" size="sm" onClick={onAdd}>
              <Plus className="mr-1 h-3.5 w-3.5" /> {t('labor.addLabor')}
            </Button>
            {onAddService && (
              <Button type="button" variant="outline" size="sm" onClick={onAddService}>
                <Wrench className="mr-1 h-3.5 w-3.5" /> {t('labor.addService')}
              </Button>
            )}
          </div>
        </div>
        <CustomerRateNote customer={customer} currencyCode={currencyCode} />
        {laborItems.length > 0 && (
          <>
            {/* Indented past the drag grip each line starts with. */}
            <div className="hidden grid-cols-[2fr_1fr_1fr_1fr_auto] gap-2 pl-7 text-xs font-medium text-muted-foreground @2xl:grid">
              <span>{t('labor.description')}</span>
              <span>{t('labor.qtyOrHours')}</span>
              <span>{t('labor.rate', { currency: cs })}</span>
              <span>{t('labor.total')}</span>
              {/* As wide as the box and the bin under it, so the headings line up. */}
              <span className="w-14">{t('lineCounts.heading')}</span>
            </div>
            <SortableQuoteLines
              count={laborItems.length}
              keyPrefix="labor"
              handleLabel={t('labor.reorderRow')}
              onMove={onMove}
              onDelete={onDelete}
              isPinned={(i) => isShopFeeLine(laborItems[i])}
              renderLine={(i, deleteLine) => (
                <QuoteLaborRow
                  labor={laborItems[i]}
                  index={i}
                  currencyCode={currencyCode}
                  onUpdate={onUpdate}
                  onDelete={deleteLine}
                  tDescriptionPlaceholder={t('labor.descriptionPlaceholder')}
                  tHourlyTag={t('labor.hourlyTag')}
                  tServiceTag={t('labor.serviceTag')}
                  tHourlyHint={t('labor.hourlyHint')}
                  tServiceHint={t('labor.serviceHint')}
                  tQty={t('labor.qty')}
                  tHours={t('labor.hours')}
                  tRate={t('labor.rate', { currency: cs })}
                  tTotal={t('labor.total')}
                  tDeleteRow={t('labor.deleteRow')}
                />
              )}
            />
            <button
              type="button"
              className="flex w-full items-center justify-center rounded-md border border-dashed border-muted-foreground/25 py-1.5 text-muted-foreground transition-colors hover:border-muted-foreground/50 hover:text-foreground"
              onClick={onAdd}
            >
              <Plus className="mr-1 h-4 w-4" />
              <span className="text-sm">{t('labor.addLabor')}</span>
            </button>
            {laborItems.some(descriptionMissing) && (
              <p className="text-xs text-destructive">{tService('descriptionMissingHint')}</p>
            )}
            <div className="flex justify-end pt-1 text-sm">
              <span className="font-medium">
                {t('labor.subtotal', { amount: formatCurrency(laborSubtotal, currencyCode) })}
              </span>
            </div>
          </>
        )}
        {laborItems.length === 0 && (
          <div className="flex gap-2">
            <button
              type="button"
              className="flex flex-1 items-center justify-center rounded-md border border-dashed border-muted-foreground/25 py-1.5 text-muted-foreground transition-colors hover:border-muted-foreground/50 hover:text-foreground"
              onClick={onAdd}
            >
              <Plus className="mr-1 h-4 w-4" />
              <span className="text-sm">{t('labor.addLabor')}</span>
            </button>
            {onAddService && (
              <button
                type="button"
                className="flex flex-1 items-center justify-center rounded-md border border-dashed border-muted-foreground/25 py-1.5 text-muted-foreground transition-colors hover:border-muted-foreground/50 hover:text-foreground"
                onClick={onAddService}
              >
                <Wrench className="mr-1 h-4 w-4" />
                <span className="text-sm">{t('labor.addService')}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </TooltipProvider>
  )
})
