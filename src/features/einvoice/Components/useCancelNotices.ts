'use client'

import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { readReasonCode } from '../Lib/status'
import { useReasonText } from './useReasonText'

/** The credit note a cancel sent, as cancelServiceRecord returns it. */
export interface CancelCreditNote {
  number: string
  status: string
  detail: string | null
}

/**
 * What the workshop is told after cancelling an invoice that went as an
 * e-invoice: whether its credit note went, failed, or may have gone; and,
 * when the cancel was refused because the invoice is still being sent, that
 * instead of the server's code.
 */
export function useCancelNotices() {
  const t = useTranslations('einvoice.cancel')
  const reasonText = useReasonText()
  return {
    creditNote(credit: CancelCreditNote | null | undefined) {
      if (!credit) return
      const reason = reasonText(credit.detail)
      if (credit.status === 'failed') {
        toast.error(t('creditNoteFailed', { number: credit.number, reason }))
      } else if (credit.status === 'uncertain') {
        // It may or may not have gone: the job's line says so, with Send again.
        toast.warning(t('creditNoteUncertain', { number: credit.number, reason }))
      } else {
        toast.success(t('creditNoteSent', { number: credit.number }))
      }
    },
    /** The cancel's refusal in words, or null when it is not one of ours. */
    refusal(error: string | null | undefined): string | null {
      return readReasonCode(error) === 'einvoiceSending' ? t('stillSending') : null
    },
  }
}
