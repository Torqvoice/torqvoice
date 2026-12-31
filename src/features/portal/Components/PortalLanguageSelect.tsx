'use client'

import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useId, useTransition } from 'react'
import { setCustomerLocale } from '@/i18n/actions'
import { localeNames, locales } from '@/i18n/config'

/** The language the portal speaks to this customer in, on this browser. */
export function PortalLanguageSelect({ className }: { className?: string }) {
  const t = useTranslations('portal.header')
  const router = useRouter()
  const locale = useLocale()
  const id = useId()
  const [switching, startSwitch] = useTransition()

  const change = (value: string) => {
    startSwitch(async () => {
      await setCustomerLocale(value)
      router.refresh()
    })
  }

  return (
    <div className={className}>
      <label htmlFor={id} className="p-muted block text-xs">
        {t('language')}
      </label>
      <select
        id={id}
        value={locale}
        disabled={switching}
        onChange={(event) => change(event.target.value)}
        className="mt-1 min-h-11 w-full rounded-md border border-current/20 bg-transparent px-2 text-sm"
      >
        {locales.map((loc) => (
          <option key={loc} value={loc}>
            {localeNames[loc]}
          </option>
        ))}
      </select>
    </div>
  )
}
