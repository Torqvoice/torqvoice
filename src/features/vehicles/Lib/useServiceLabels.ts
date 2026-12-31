import { useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { serviceWords } from './serviceWords'

const PAYMENTS = new Set(['paid', 'partial', 'unpaid'])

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
      ...serviceWords(t),
      /** What has been paid. Anything unknown reads as unpaid. */
      payment: (value: string) => tPayment(PAYMENTS.has(value) ? value : 'unpaid'),
    }),
    [t, tPayment]
  )
}
