'use client'

import { useTranslations } from 'next-intl'
import { Eye } from 'lucide-react'

/**
 * The one line that explains why nothing on the job can be typed into, for
 * somebody whose role may read jobs and not change them. The fields used to
 * look live and throw away what was written in them.
 */
export function ViewOnlyBanner() {
  const t = useTranslations('service.page')
  return (
    <div
      role="status"
      data-testid="view-only-banner"
      className="flex items-start gap-2.5 rounded-lg border bg-muted/50 px-4 py-3"
    >
      <Eye className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="text-sm">{t('viewOnly')}</p>
    </div>
  )
}
