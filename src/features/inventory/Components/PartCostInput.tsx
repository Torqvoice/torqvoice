'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import {
  costFromNetAndTax,
  netFromCostAndTax,
  parsePurchaseTaxPercent,
} from '@/features/inventory/Lib/partPricing'

type CostOptions = { commit?: boolean }

/**
 * The Cost box of a part line, with the purchase tax folded into it.
 *
 * A workshop that cannot reclaim the tax its suppliers charge pays the net
 * price plus that tax, and that is what the part really cost: what markup is
 * worked out from and what the margin is measured against. So the box shows
 * the cost with the tax in, marked with a small "+7%" tag, while what is typed
 * into it is the net price from the supplier's invoice, the figure that is
 * actually in front of whoever is entering it. The tag opens the net price and
 * the rate, so a used part bought without tax can be set to 0%.
 *
 * A line with no rate (a part stocked without one, or every line of a workshop
 * that reclaims its purchase tax) is an ordinary cost box with no tag.
 *
 * On a stocked part (`askWhenUnknown`) a cost without a rate may or may not
 * have the tax in it: parts stocked before the rate was kept don't say. The
 * tag then asks, and nothing changes until somebody answers.
 */
export function PartCostInput({
  id,
  unitCost,
  costTaxPercent,
  workshopRate,
  onCostChange,
  onRateChange,
  placeholder,
  title,
  invalidProps,
  askWhenUnknown = false,
}: {
  id?: string
  unitCost: unknown
  /** The line's purchase tax; null or undefined when its cost was entered whole. */
  costTaxPercent: number | null | undefined
  /** The workshop's purchase tax, offered in the tag; null when it has none. */
  workshopRate: number | null | undefined
  onCostChange: (value: string | number, options?: CostOptions) => void
  /** Called before the matching cost change, so the line is never half updated. */
  onRateChange: (rate: number | null) => void
  placeholder?: string
  title?: string
  invalidProps?: Record<string, unknown>
  /** Offer to say whether a cost with no rate has the workshop's tax in it. */
  askWhenUnknown?: boolean
}) {
  const t = useTranslations('service.parts.purchaseTax')
  const rate = parsePurchaseTaxPercent(costTaxPercent)
  const taxed = rate !== null && rate > 0
  const workshop = parsePurchaseTaxPercent(workshopRate)
  const unknown = askWhenUnknown && rate === null && workshop !== null && workshop > 0
  // Only on a cost that carries a rate, or that is asked about: a tag on every
  // other line would only be noise.
  const showTag = rate !== null || unknown
  // What is being typed, as typed, while the box has focus. The cost itself is
  // worked out from it on every keystroke, but the box keeps showing the
  // digits going in rather than a figure recomputed back from the cost.
  const [draft, setDraft] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  const net = taxed ? netFromCostAndTax(unitCost, rate) : Number(unitCost) || 0
  const shown = draft ?? (taxed ? String(Number(unitCost) || 0) : String(unitCost ?? 0))

  // The net price the cost already stands for leaves the cost alone. A cost off
  // an invoice can sit a cent away from its rounded net price plus tax, and
  // only clicking into the box must not move it.
  const costFor = (typed: string) => {
    if (!taxed) return typed
    return typed !== '' && Number(typed) === net
      ? Number(unitCost) || 0
      : costFromNetAndTax(typed, rate)
  }

  const setRate = (next: number | null) => {
    onRateChange(next)
    onCostChange(next && next > 0 ? costFromNetAndTax(net, next) : net, { commit: true })
  }

  return (
    <div className="relative w-full">
      <Input
        id={id}
        type="number"
        min="0"
        step="0.01"
        inputMode="decimal"
        placeholder={placeholder}
        title={taxed ? t('typeNet', { rate }) : title}
        value={shown}
        onFocus={() => setDraft(taxed ? String(net) : String(unitCost ?? ''))}
        onChange={(e) => {
          setDraft(e.target.value)
          onCostChange(costFor(e.target.value))
        }}
        // The margin is restated here rather than on each keystroke: a cost
        // still being typed is not a cost anyone meant.
        onBlur={(e) => {
          setDraft(null)
          onCostChange(costFor(e.target.value), { commit: true })
        }}
        className={cn(
          showTag &&
            '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'
        )}
        {...invalidProps}
      />
      {showTag && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t('open')}
              className={cn(
                // Sits on the box's top edge rather than inside it: the Cost
                // column is narrow, and a tag inside covered the figure.
                'absolute -top-2 right-1.5 h-4 rounded-full border bg-background px-1 text-[10px] leading-none tabular-nums',
                taxed ? 'border-primary/60 text-primary' : 'border-border text-muted-foreground'
              )}
            >
              {unknown
                ? t('unknown')
                : draft !== null && taxed
                  ? t('net')
                  : taxed
                    ? `+${rate}%`
                    : '0%'}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-3 p-3 text-sm">
            {unknown ? (
              <>
                <p className="text-xs text-muted-foreground">
                  {t('unknownIntro', { rate: workshop })}
                </p>
                <div className="flex flex-col gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onRateChange(workshop)}
                  >
                    {t('included', { rate: workshop })}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setRate(workshop)}
                  >
                    {t('add', { rate: workshop })}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setRate(0)}>
                    {t('none')}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">{t('intro')}</p>
                <label className="flex items-center justify-between gap-3">
                  <span>{t('netPrice')}</span>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    className="h-8 w-28"
                    value={net}
                    onChange={(e) =>
                      onCostChange(
                        taxed ? costFromNetAndTax(e.target.value, rate) : e.target.value,
                        {
                          commit: true,
                        }
                      )
                    }
                  />
                </label>
                <label className="flex items-center justify-between gap-3">
                  <span>{t('rate')}</span>
                  <span className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      inputMode="decimal"
                      className="h-8 w-20"
                      value={rate ?? 0}
                      onChange={(e) => setRate(parsePurchaseTaxPercent(e.target.value) ?? 0)}
                    />
                    %
                  </span>
                </label>
                <div className="flex items-center justify-between border-t pt-2 font-medium">
                  <span>{t('cost')}</span>
                  <span className="tabular-nums">
                    {(taxed ? costFromNetAndTax(net, rate) : net).toFixed(2)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {workshop !== null && (
                    <button
                      type="button"
                      className="rounded-full border border-primary/50 bg-primary/15 px-2 text-xs text-primary"
                      onClick={() => setRate(workshop)}
                    >
                      {t('workshopRate', { rate: workshop })}
                    </button>
                  )}
                  <button
                    type="button"
                    className="rounded-full border bg-muted px-2 text-xs text-muted-foreground"
                    onClick={() => setRate(0)}
                  >
                    {t('none')}
                  </button>
                </div>
              </>
            )}
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
