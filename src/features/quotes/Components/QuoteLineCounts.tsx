'use client'

import { useId } from 'react'
import { useTranslations } from 'next-intl'
import { Checkbox } from '@/components/ui/checkbox'

/**
 * Whether a quote line counts in the total: ticked, it does.
 *
 * It was the other way round, an empty box with no word beside it that took
 * the line out of the price when ticked. The column says what it is on a wide
 * screen; on a phone, where the lines have no headings, the box does.
 */
export function QuoteLineCounts({
  excluded,
  onChange,
}: {
  excluded: boolean
  onChange: (excluded: boolean) => void
}) {
  const t = useTranslations('quotes.lineCounts')
  const id = useId()
  return (
    <>
      <Checkbox
        id={id}
        checked={!excluded}
        onCheckedChange={(checked) => onChange(checked !== true)}
        aria-label={t('label')}
        title={excluded ? t('leftOutHint') : t('countsHint')}
      />
      <label htmlFor={id} className="inline-block text-xs text-muted-foreground @2xl:hidden">
        {t('heading')}
      </label>
    </>
  )
}
