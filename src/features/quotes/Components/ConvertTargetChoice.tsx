'use client'

import { Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useServiceType } from '@/components/service-type-context'
import { SearchableSelect } from '@/components/ui/searchable-select'
import { formatCurrency } from '@/lib/format'
import { ConvertConflictChoices } from './ConvertConflictChoices'
import type { ConvertTarget, ConvertTargetsState } from './useConvertTargets'

/** A job's number and title, without the number twice when the title carries it. */
function convertTargetLabel(target: ConvertTarget) {
  if (!target.invoiceNumber || target.title.includes(target.invoiceNumber)) return target.title
  return `${target.invoiceNumber} · ${target.title}`
}

/** A new work order, or one the vehicle already has open. */
export function ConvertTargetChoice({
  state,
  showNone,
  currencyCode,
  distanceUnit,
  leftOutCount = 0,
}: {
  state: ConvertTargetsState
  /** Says that there is no open work order, once there is a vehicle to say it of. */
  showNone: boolean
  currencyCode: string
  distanceUnit: string
  /** How many of the quote's lines are left out of the total. */
  leftOutCount?: number
}) {
  const t = useTranslations('quotes')
  const marine = useServiceType() === 'marine'
  const hasConvertTargets = state.convertTargets.length > 0

  return (
    <div className="space-y-2">
      <label className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm">
        <input
          type="radio"
          name="convert-mode"
          className="mt-0.5"
          checked={state.convertMode === 'new'}
          onChange={() => state.setConvertMode('new')}
        />
        <span className="font-medium">{t('page.convertNew')}</span>
      </label>
      <div
        className={`space-y-2 rounded-lg border p-3 text-sm ${
          hasConvertTargets ? '' : 'opacity-60'
        }`}
      >
        <label
          className={`flex items-start gap-2 ${
            hasConvertTargets ? 'cursor-pointer' : 'cursor-not-allowed'
          }`}
        >
          <input
            type="radio"
            name="convert-mode"
            className="mt-0.5"
            checked={state.convertMode === 'existing'}
            disabled={!hasConvertTargets}
            onChange={() => state.setConvertMode('existing')}
          />
          <span className="font-medium">{t('page.convertExisting')}</span>
        </label>
        {!hasConvertTargets && showNone && !state.loadingConvertTargets && (
          <p className="pl-5 text-xs text-muted-foreground">
            {t(marine ? 'page.convertNoOpenWorkOrdersMarine' : 'page.convertNoOpenWorkOrders')}
          </p>
        )}
        {state.convertMode === 'existing' && hasConvertTargets && (
          <>
            <SearchableSelect
              value={state.convertTargetId}
              onValueChange={state.setConvertTargetId}
              placeholder={t('page.convertSelectWorkOrder')}
              options={state.convertTargets.map((target) => ({
                value: target.id,
                label: convertTargetLabel(target),
              }))}
            />
            <p className="text-xs text-muted-foreground">{t('page.convertExistingHint')}</p>
            {state.loadingConvertConflicts && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {t('page.convertConflicts.checking')}
              </p>
            )}
            {state.convertConflicts.length > 0 && (
              <ConvertConflictChoices
                conflicts={state.convertConflicts}
                resolutions={state.convertResolutions}
                onChoose={state.setConvertResolution}
                money={(amount) => formatCurrency(amount, currencyCode)}
                distanceUnit={distanceUnit}
              />
            )}
          </>
        )}
      </div>
      {leftOutCount > 0 && (
        <p className="text-sm">{t('page.convertLeftOut', { count: leftOutCount })}</p>
      )}
    </div>
  )
}
