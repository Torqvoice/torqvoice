import { redirect } from 'next/navigation'
import { getLayoutData } from '@/lib/get-layout-data'
import { settingsAccess } from '@/lib/settings-access'
import { SettingsShell } from '../../settings/settings-shell'

/**
 * The settings that belong to the person and not to the workshop: account,
 * appearance and shortcuts. Everybody who can sign in may open them, whatever
 * their role, because everybody has a password to change.
 *
 * A folder of its own, beside `settings/`, and not an exception inside that
 * layout: a layout is not drawn again when somebody moves between the pages
 * under it, so a check there that let one page through would let the next one
 * through as well. Only put a page here that shows and changes nothing of the
 * workshop's.
 */
export default async function OwnSettingsLayout({ children }: { children: React.ReactNode }) {
  const data = await getLayoutData()

  if (data.status === 'unauthenticated') redirect('/auth/sign-in')
  if (data.status === 'no-organization') redirect('/onboarding')

  const access = await settingsAccess(data.userId, data.role)

  return (
    <SettingsShell
      organizationId={data.organizationId}
      organizationCreatedAt={data.organizationCreatedAt}
      canEdit
      ownOnly={!access.canRead}
    >
      {children}
    </SettingsShell>
  )
}
