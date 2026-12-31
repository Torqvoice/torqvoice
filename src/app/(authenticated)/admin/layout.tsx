import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { sessionOrganizationScope } from '@/lib/session-scope'
import { PageHeader } from '@/components/page-header'
import { AdminNav } from './admin-nav'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getCachedSession()

  if (!session?.user?.id) redirect('/auth/sign-in')

  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { isSuperAdmin: true },
  })

  // Not on a session a workshop minted for a phone (lib/session-scope.ts).
  if (!user?.isSuperAdmin || sessionOrganizationScope(session)) redirect('/')

  const t = await getTranslations('admin')

  return (
    // The phone's bottom bar takes 3.5rem under the page, as on settings.
    <div className="flex h-[calc(100svh-3.5rem)] flex-col md:h-svh">
      <PageHeader />
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 pt-0">
        <div className="shrink-0">
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{t('layout.title')}</h1>
          <p className="mt-1 text-muted-foreground">{t('layout.description')}</p>
        </div>
        {/* Beside the page only where there is room for both, as on settings. */}
        <div className="@container flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-4 @[45rem]:flex-row @[45rem]:gap-6">
            <aside className="w-full shrink-0 overflow-y-auto @[45rem]:w-56 @4xl:w-64">
              <AdminNav />
            </aside>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto pb-8">
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
