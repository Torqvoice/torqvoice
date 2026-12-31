import { PageHeader } from '@/components/page-header'
import { SettingsNav } from './settings-nav'
import { SettingsPermissionProvider } from './settings-permission-context'
import { UnsavedSettingsGuard } from './unsaved-settings'
import { getLayoutData } from '@/lib/get-layout-data'
import { getFeatures } from '@/lib/features'
import { isCloudLinked } from '@/lib/torqvoice-com-link'
import { isSupportEnabled } from '@/lib/support'
import { redirect } from 'next/navigation'
import { getCachedMembership } from '@/lib/cached-session'
import { hasPermission, PermissionAction, PermissionSubject } from '@/lib/permissions'
import { getTranslations } from 'next-intl/server'
import { newSettingsEntries } from '@/features/settings/Lib/featureHints'
import { SettingsSpotlight } from '@/features/settings/Components/SettingsSpotlight'
import { Suspense } from 'react'

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const data = await getLayoutData()

  if (data.status === 'unauthenticated') redirect('/auth/sign-in')
  if (data.status === 'no-organization') redirect('/onboarding')

  // Check if user has settings access and edit permission
  const isOwnerOrAdmin =
    data.role === 'owner' || data.role === 'admin' || data.role === 'super_admin'
  let canReadSettings = true
  let canEditSettings = true
  if (!isOwnerOrAdmin) {
    const membership = await getCachedMembership(data.userId)
    // Members with a custom role have restricted access based on permissions
    if (membership?.roleId) {
      const userPermissions = membership?.customRole?.permissions ?? []
      canReadSettings = hasPermission(userPermissions, {
        action: PermissionAction.READ,
        subject: PermissionSubject.SETTINGS,
      })
      canEditSettings = hasPermission(userPermissions, {
        action: PermissionAction.UPDATE,
        subject: PermissionSubject.SETTINGS,
      })
      if (!canReadSettings) redirect('/')
    }
    // Members without a custom role keep full access (defaults to true)
  }

  const features = await getFeatures(data.organizationId)
  const supportEnabled = await isSupportEnabled()
  // Subscription pages only on the app torqvoice.com bills for, not on any
  // install that copied TORQVOICE_MODE=cloud.
  const cloudLinked = await isCloudLinked()
  const t = await getTranslations('settings')
  const newItems = newSettingsEntries({ organizationCreatedAt: data.organizationCreatedAt })

  return (
    <SettingsPermissionProvider canEdit={canEditSettings}>
      {/* Lands a deep link from search on its card or field. */}
      <Suspense fallback={null}>
        <SettingsSpotlight />
      </Suspense>
      {/* On a phone the app layout keeps 3.5rem under the page for the bottom
          tab bar; a full-height column on top of that put the end of every
          settings page under the bar and made the window scroll as well. */}
      <div className="flex h-[calc(100svh-3.5rem)] flex-col md:h-svh">
        <PageHeader />
        <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 pt-0">
          <div className="shrink-0">
            <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{t('title')}</h1>
            <p className="mt-1 hidden text-muted-foreground sm:block">{t('subtitle')}</p>
          </div>
          {/* Measured by the room there is, not by the window: an upright tablet
              with the app's own menu open has half the window left, and a second
              menu beside it squeezed every settings page into a strip. The menu
              goes above the page there, as it does on a phone. */}
          <div className="@container flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col gap-6 @[45rem]:flex-row">
              <aside className="hidden shrink-0 overflow-y-auto @[45rem]:block @[45rem]:w-56 @4xl:w-64">
                <SettingsNav
                  features={features}
                  isCloud={cloudLinked}
                  supportEnabled={supportEnabled}
                  newItems={newItems}
                />
              </aside>
              <div className="-mx-1 min-w-0 flex-1 overflow-y-auto px-1 pb-8">
                <div className="mb-4 @[45rem]:hidden">
                  <SettingsNav
                    features={features}
                    isCloud={cloudLinked}
                    supportEnabled={supportEnabled}
                    newItems={newItems}
                    mobile
                  />
                </div>
                {/* The forms keep what they were first given. Keyed by workshop, so
                    switching to another one while a page is open starts them
                    over on its values: Save wrote the first workshop's name and
                    bank details to the second. */}
                <UnsavedSettingsGuard key={data.organizationId}>{children}</UnsavedSettingsGuard>
              </div>
            </div>
          </div>
        </div>
      </div>
    </SettingsPermissionProvider>
  )
}
