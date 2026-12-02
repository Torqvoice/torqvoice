'use client'

import { useTranslations } from 'next-intl'
import { readReasonCode } from '../Lib/status'

/**
 * An e-invoice's failure reason in the viewer's language: Torqvoice's own
 * reasons are stored as codes and worded here; the access point's own
 * refusal is shown as it came.
 */
export function useReasonText() {
  const t = useTranslations('einvoice')
  return (detail: string | null | undefined): string => {
    const code = readReasonCode(detail)
    if (code) return t(`reasons.${code}`)
    return detail || t('status.unknownReason')
  }
}
