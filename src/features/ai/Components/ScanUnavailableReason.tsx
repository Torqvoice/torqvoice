'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { handleGated } from '@/components/upgrade-gate'
import type { ScanAvailability } from '../Lib/scanAvailability.server'

const linkClass = 'font-medium text-primary underline-offset-2 hover:underline'

/**
 * Why scanning is off, with the way to switch it on for whoever may: the AI
 * providers in the integrations catalog, or the plans when the plan is what
 * leaves it out. Someone who cannot change settings gets the reason alone.
 */
export function ScanUnavailableReason({ availability }: { availability: ScanAvailability }) {
  const t = useTranslations('vehicles.form')
  const ts = useTranslations('common.shared')
  const { reason, canEditSettings } = availability
  if (reason === 'notInPlan') {
    return (
      <>
        {t('scanNotInPlan')}
        {canEditSettings && (
          <>
            {' '}
            <button
              type="button"
              className={linkClass}
              onClick={() => handleGated({ gated: { feature: 'ai' } })}
            >
              {ts('viewPlans')}
            </button>
          </>
        )}
      </>
    )
  }
  if (!canEditSettings) return <>{t('scanNeedsAiAsk')}</>
  return (
    <>
      {t('scanNeedsAi')}{' '}
      <Link href="/settings/integrations?category=ai" className={linkClass}>
        {t('scanSetUpAi')}
      </Link>
    </>
  )
}
