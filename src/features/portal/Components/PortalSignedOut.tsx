'use client'

import { useTranslations } from 'next-intl'

/**
 * "You have been signed out", with the way back in. Said where something
 * could not be sent because the session ran out, since trying again would
 * fail the same way every time.
 *
 * The sign-in opens beside this page and not instead of it, so what the
 * customer wrote is still here when they come back.
 */
export function PortalSignedOut({ orgParam }: { orgParam: string }) {
  const t = useTranslations('portal.shell')
  return (
    <>
      {t('signedOut')}{' '}
      <a
        href={`/portal/${orgParam}/auth/login`}
        target="_blank"
        rel="noreferrer"
        className="inline-block py-1 font-semibold underline underline-offset-2"
      >
        {t('signInAgain')}
      </a>
    </>
  )
}
