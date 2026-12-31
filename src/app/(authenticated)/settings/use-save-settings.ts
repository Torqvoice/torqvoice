'use client'

import { useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { handleGated } from '@/components/upgrade-gate'
import { setSettings } from '@/features/settings/Actions/settingsActions'

/**
 * Saves settings and answers whether they were saved.
 *
 * A refused save comes back as an answer, not as an exception, and a dropped
 * connection the other way around. Either is said here, so a settings page
 * only has to say "saved" when this answers true.
 */
export function useSaveSettings() {
  const t = useTranslations('settings.notSaved')

  return useCallback(
    async (entries: Record<string, string>): Promise<boolean> => {
      const result = await setSettings(entries).catch(() => null)
      if (result?.success) return true
      if (handleGated(result)) return false
      const signedOut = result?.error === 'Unauthorized'
      toast.error(t('title'), {
        description: signedOut ? t('signedOut') : result?.error || t('connection'),
      })
      return false
    },
    [t]
  )
}
