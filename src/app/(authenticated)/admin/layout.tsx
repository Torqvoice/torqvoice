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
    <div className="flex h-[calc(100svh-3.5rem)] flex-col md:h-svh">
      <PageHeader />
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 pt-0">
        <div className="shrink-0">
          <h1 className="text-3xl font-bold tracking-tight">{t('layout.title')}</h1>
          <p className="mt-1 text-muted-foreground">{t('layout.description')}</p>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-6 md:flex-row">
          <aside className="w-full shrink-0 overflow-y-auto md:w-56 lg:w-64">
            <AdminNav />
          </aside>
          <div className="flex min-w-0 flex-1 flex-col overflow-y-auto pb-8">{children}</div>
        </div>
      </div>
    </div>
  )
}
