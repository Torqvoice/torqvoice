'use client'

import { createContext, type ReactNode, useContext } from 'react'
import { useTranslations } from 'next-intl'
import { useServiceType } from '@/components/service-type-context'
import { cn } from '@/lib/utils'

const IncludedAiContext = createContext(false)

/** Told by the layout whether this workshop's AI is the one in its plan. */
export function IncludedAiProvider({
  included,
  children,
}: {
  included: boolean
  children: ReactNode
}) {
  return <IncludedAiContext.Provider value={included}>{children}</IncludedAiContext.Provider>
}

/** Whether AI here runs on the platform's account rather than the workshop's own provider. */
export function useIncludedAi(): boolean {
  return useContext(IncludedAiContext)
}

export type IncludedAiUse =
  | 'askVehicle'
  | 'askCustomer'
  | 'serviceDescription'
  | 'historySummary'
  | 'commonIssues'
  | 'document'
  | 'partPhoto'
  | 'importMapping'

/**
 * What is sent where, at each place the included AI is used. Nothing for a
 * workshop with its own provider: what it connected, it knows about.
 */
export function IncludedAiNotice({ use, className }: { use: IncludedAiUse; className?: string }) {
  const t = useTranslations('aiChat.included')
  const marine = useServiceType() === 'marine'
  if (!useIncludedAi()) return null

  const key =
    marine && (use === 'askVehicle' || use === 'serviceDescription' || use === 'historySummary')
      ? (`${use}Marine` as const)
      : use
  return (
    <p className={cn('text-xs text-muted-foreground', className)} data-testid="included-ai-notice">
      {t(key)}
    </p>
  )
}
