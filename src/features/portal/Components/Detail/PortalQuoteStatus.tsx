import { useTranslations } from 'next-intl'
import type { CustomerQuoteState } from '../../Lib/quoteVisibility'
import { PortalStatus } from './PortalPageParts'

/**
 * Where a quote stands, in the customer's words. The workshop's own say what
 * the workshop did: "Sent" to somebody who received it and has to answer,
 * still "Sent" once it has run out, "Converted" for a job.
 */
export function PortalQuoteStatus({ state }: { state: CustomerQuoteState }) {
  const t = useTranslations('portal.quotes')
  const tStatus = useTranslations('quotes.statusLabels')
  return (
    <PortalStatus kind="quote" status={state === 'waiting' ? 'sent' : state}>
      {state === 'waiting'
        ? t('waitingTitle')
        : state === 'converted'
          ? t('nowJob')
          : tStatus(state)}
    </PortalStatus>
  )
}
