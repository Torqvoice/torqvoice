'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Inbox, RefreshCw } from 'lucide-react'
import { useEInvoicingEnabled } from '@/components/einvoicing-context'
import { checkCustomerEInvoice } from '../Actions/eInvoiceActions'

type Answer = Awaited<ReturnType<typeof checkCustomerEInvoice>>['data']

/**
 * Whether this customer receives e-invoices, next to their tax ID on their
 * page. Asked from the Peppol network (kept for a day); nothing is shown
 * until there is an answer, and nothing at all for a workshop that does not
 * send e-invoices.
 */
export function EInvoiceCustomerBadge({
  customerId,
  taxId,
  countryCode,
}: {
  customerId: string
  taxId: string | null
  countryCode: string | null | undefined
}) {
  const t = useTranslations('einvoice.customer')
  const enabled = useEInvoicingEnabled()
  const [answer, setAnswer] = useState<Answer>(undefined)
  const [checking, setChecking] = useState(false)

  const ask = async (force: boolean) => {
    setChecking(true)
    const result = await checkCustomerEInvoice(customerId, force).catch(() => null)
    setChecking(false)
    setAnswer(result?.success ? result.data : undefined)
  }

  // Asked again when the number or the country the answer depends on changes.
  useEffect(() => {
    if (enabled && taxId) void ask(false)
  }, [enabled, customerId, taxId, countryCode])

  if (!enabled || !taxId || !answer || answer.state === 'off') return null

  if (answer.state === 'receives') {
    return (
      <span
        title={t('receivesHelp', { peppolId: answer.peppolId })}
        data-testid="einvoice-badge"
        className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
      >
        <Inbox className="h-3 w-3" />
        {t('receives')}
      </span>
    )
  }
  const text =
    answer.state === 'notRegistered'
      ? t('notRegistered')
      : answer.state === 'noOrgNumber'
        ? t('noOrgNumber')
        : t('unavailable')
  return (
    <span
      title={answer.state === 'notRegistered' ? t('notRegisteredHelp') : undefined}
      data-testid="einvoice-badge"
      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-muted-foreground"
    >
      {text}
      {answer.state !== 'noOrgNumber' && (
        <button
          type="button"
          onClick={() => void ask(true)}
          disabled={checking}
          aria-label={t('check')}
          title={t('check')}
          className="rounded p-0.5 hover:text-foreground"
        >
          <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
        </button>
      )}
    </span>
  )
}
