'use client'

import { useTranslations } from 'next-intl'
import { useFormatCurrency } from '@/components/currency-settings-context'

/**
 * Said over the labor lines of a customer with an hourly rate of their own, so
 * nobody wonders why a new line does not start at the workshop's rate.
 */
export function CustomerRateNote({
  customer,
  currencyCode,
}: {
  customer: { name: string; laborRate?: number | null } | null | undefined
  currencyCode: string
}) {
  const t = useTranslations('customers.detail')
  const formatCurrency = useFormatCurrency()
  if (customer?.laborRate == null) return null
  return (
    <p data-testid="customer-rate-note" className="text-xs text-muted-foreground">
      {t('laborRateNote', {
        name: customer.name,
        rate: formatCurrency(customer.laborRate, currencyCode),
      })}
    </p>
  )
}
