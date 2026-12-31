import { redirect } from 'next/navigation'
import { getLayoutData } from '@/lib/get-layout-data'
import { settingsAccess } from '@/lib/settings-access'
import { SettingsShell } from './settings-shell'

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const data = await getLayoutData()

  if (data.status === 'unauthenticated') redirect('/auth/sign-in')
  if (data.status === 'no-organization') redirect('/onboarding')

  // The workshop's settings need settings access. Anyone else is taken to the
  // settings that are their own.
  const access = await settingsAccess(data.userId, data.role)
  if (!access.canRead) redirect('/settings/account')

  return (
    <SettingsShell
      organizationId={data.organizationId}
      organizationCreatedAt={data.organizationCreatedAt}
      canEdit={access.canEdit}
    >
      {children}
    </SettingsShell>
  )
}
