'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useFormatCurrency } from '@/components/currency-settings-context'
import {
  MAX_MARKUP_TIERS,
  type MarkupTier,
  markupPercentForCost,
  parseMarkupTiers,
  priceFromCostAndMarkup,
} from '@/features/inventory/Lib/partPricing'

/**
 * A band as it is being typed. Kept as text so a field can be cleared and
 * typed again without snapping to 0. The last band has no ceiling: it takes
 * every cost above the one before it.
 */
export interface MarkupBandDraft {
  upTo: string
  percent: string
}

/** The bands a saved matrix is edited as. */
export function draftsFromTiers(tiers: readonly MarkupTier[]): MarkupBandDraft[] {
  return tiers.map((tier) => ({
    upTo: tier.upTo === null ? '' : String(tier.upTo),
    percent: String(tier.percent),
  }))
}

/**
 * The bands a matrix starts with when it is first switched on: one band to
 * fill in and the open band above it, at the markup the workshop already uses.
 */
export function startingDrafts(defaultMarkupPercent: string): MarkupBandDraft[] {
  const percent = defaultMarkupPercent && defaultMarkupPercent !== '0' ? defaultMarkupPercent : ''
  return [
    { upTo: '', percent },
    { upTo: '', percent },
  ]
}

/**
 * The matrix the drafts describe, as it will be saved and applied. The last
 * draft is always the open band, whatever its ceiling field held.
 */
export function tiersFromDrafts(drafts: readonly MarkupBandDraft[]): MarkupTier[] {
  return parseMarkupTiers(
    drafts.map((draft, i) => ({
      upTo: i === drafts.length - 1 ? null : draft.upTo,
      percent: draft.percent,
    }))
  )
}

/** Whether every band has its markup, and every band but the last its ceiling. */
export function draftsAreFilledIn(drafts: readonly MarkupBandDraft[]): boolean {
  return drafts.every((draft, i) => {
    const percent = draft.percent.trim() === '' ? Number.NaN : Number(draft.percent)
    const ceiling = i === drafts.length - 1 ? 1 : Number(draft.upTo)
    return percent >= 0 && Number.isFinite(percent) && ceiling > 0 && Number.isFinite(ceiling)
  })
}

/** A cost that sits inside a band, for its worked example. */
function exampleCost(previousCeiling: number, ceiling: number | null): number {
  if (ceiling === null) return previousCeiling > 0 ? previousCeiling * 2 : 100
  return Math.round(((previousCeiling + ceiling) / 2) * 100) / 100
}

/**
 * Edits the markup matrix: bands of unit cost, each with its markup, ending
 * in an open band for everything above. Each band shows what a part inside it
 * would sell for, and a cost can be tried against the whole matrix, so the
 * numbers can be checked before anything is priced with them.
 */
export function MarkupMatrixEditor({
  drafts,
  onChange,
}: {
  drafts: MarkupBandDraft[]
  onChange: (drafts: MarkupBandDraft[]) => void
}) {
  const t = useTranslations('settings.workshop.markupMatrix')
  const formatCurrency = useFormatCurrency()
  const [tryCost, setTryCost] = useState('')

  const update = (index: number, field: keyof MarkupBandDraft, value: string) =>
    onChange(drafts.map((draft, i) => (i === index ? { ...draft, [field]: value } : draft)))

  const remove = (index: number) => onChange(drafts.filter((_, i) => i !== index))

  // A new band goes in just below the open one, the highest band with a
  // ceiling, at the open band's markup until another is typed.
  const add = () => {
    const open = drafts[drafts.length - 1]
    onChange([...drafts.slice(0, -1), { upTo: '', percent: open?.percent ?? '' }, open])
  }

  const tiers = tiersFromDrafts(drafts)
  const tried = Number(tryCost)
  const tryPercent =
    tryCost.trim() !== '' && Number.isFinite(tried) && tried >= 0 && tiers.length > 0
      ? markupPercentForCost(tried, { markupTiers: tiers })
      : null

  let previousCeiling = 0
  const rows = drafts.map((draft, index) => {
    const isOpen = index === drafts.length - 1
    const ceiling = isOpen ? null : Number(draft.upTo)
    const ceilingTyped = !isOpen && draft.upTo.trim() !== ''
    // Ceilings go up band by band; one at or below the band before it is
    // never reached, and saving would quietly sort it somewhere else.
    const outOfOrder =
      ceilingTyped && (!Number.isFinite(ceiling) || (ceiling as number) <= previousCeiling)
    const percent = Number(draft.percent)
    const example =
      draft.percent.trim() !== '' &&
      Number.isFinite(percent) &&
      percent >= 0 &&
      (isOpen || (ceilingTyped && !outOfOrder))
        ? exampleCost(previousCeiling, ceiling)
        : null
    const row = { draft, index, isOpen, outOfOrder, example, previousCeiling, percent }
    if (ceilingTyped && !outOfOrder) previousCeiling = ceiling as number
    return row
  })

  return (
    <div className="space-y-3">
      <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.2fr)_2rem] gap-3 px-1 text-xs font-medium text-muted-foreground sm:grid">
        <span>{t('unitCost')}</span>
        <span>{t('markup')}</span>
        <span>{t('example')}</span>
        <span />
      </div>
      {rows.map(({ draft, index, isOpen, outOfOrder, example, previousCeiling, percent }) => (
        <div
          key={index}
          className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_2rem] items-center gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.2fr)_2rem]"
        >
          {isOpen ? (
            <span className="text-sm text-muted-foreground">
              {previousCeiling > 0
                ? t('above', { amount: formatCurrency(previousCeiling) })
                : t('everyCost')}
            </span>
          ) : (
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-sm text-muted-foreground">{t('upTo')}</span>
              <Input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                aria-label={t('upToLabel', { band: index + 1 })}
                aria-invalid={outOfOrder || undefined}
                value={draft.upTo}
                onChange={(e) => update(index, 'upTo', e.target.value)}
                className="w-full max-w-32"
              />
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              aria-label={t('markupLabel', { band: index + 1 })}
              value={draft.percent}
              onChange={(e) => update(index, 'percent', e.target.value)}
              className="w-full max-w-24"
            />
            <span className="text-sm text-muted-foreground">%</span>
          </div>
          <span className="hidden text-sm tabular-nums text-muted-foreground sm:block">
            {example !== null &&
              t('exampleValue', {
                cost: formatCurrency(example),
                price: formatCurrency(priceFromCostAndMarkup(example, percent)),
              })}
          </span>
          {isOpen || drafts.length <= 2 ? (
            <span />
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground"
              aria-label={t('remove', { band: index + 1 })}
              onClick={() => remove(index)}
            >
              <X className="h-4 w-4" />
            </Button>
          )}
          {outOfOrder && (
            <p className="col-span-full text-xs text-destructive">{t('outOfOrder')}</p>
          )}
        </div>
      ))}
      {drafts.length < MAX_MARKUP_TIERS && (
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus className="mr-1 h-4 w-4" />
          {t('add')}
        </Button>
      )}
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2.5 text-sm">
        <label htmlFor="markupMatrixTryCost" className="font-medium">
          {t('tryCost')}
        </label>
        <Input
          id="markupMatrixTryCost"
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          value={tryCost}
          onChange={(e) => setTryCost(e.target.value)}
          className="h-8 w-28 bg-background"
        />
        {tryPercent !== null && (
          <span>
            {t.rich('tryResult', {
              price: formatCurrency(priceFromCostAndMarkup(tried, tryPercent)),
              percent: tryPercent,
              strong: (chunks) => <strong>{chunks}</strong>,
            })}
          </span>
        )}
      </div>
    </div>
  )
}
