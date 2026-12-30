import { useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { statusMessageKeys } from '../Components/service-detail/types'

/**
 * Status keys under service.basicInfo.statusOptions, by stored value. A
 * booking stores `scheduled`, and older demo data still has `in_progress`
 * from before the values were hyphenated.
 */
const STATUS_KEYS: Record<string, string> = {
  ...statusMessageKeys,
  scheduled: 'scheduled',
  in_progress: 'in_progress',
  waiting_parts: 'waiting_parts',
}

const PAYMENTS = new Set(['paid', 'partial', 'unpaid'])

const TYPES = new Set(['maintenance', 'repair', 'upgrade', 'inspection'])

/**
 * A work order's status, type and payment as the reader's language says them.
 *
 * Lists printed the stored value ("in-progress", "maintenance") in English
 * whatever the language, while the work order itself said "In Progress". A
 * value with no label yet, such as a type added later, prints as stored
 * rather than as a missing message.
 */
export function useServiceLabels() {
  const t = useTranslations('service.basicInfo')
  const tPayment = useTranslations('billing.report.status')
  // Stable between renders, so a list can filter and sort by them inside a memo.
  return useMemo(
    () => ({
      status: (value: string) =>
        STATUS_KEYS[value] ? t(`statusOptions.${STATUS_KEYS[value]}`) : value,
      type: (value: string) => (TYPES.has(value) ? t(`typeOptions.${value}`) : value),
      /** What has been paid. Anything unknown reads as unpaid. */
      payment: (value: string) => tPayment(PAYMENTS.has(value) ? value : 'unpaid'),
    }),
    [t, tPayment]
  )
}
