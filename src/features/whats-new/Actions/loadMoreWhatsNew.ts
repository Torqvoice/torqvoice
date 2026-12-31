'use server'

import { getLocale } from 'next-intl/server'
import { z } from 'zod'
import { isCloudMode } from '@/lib/features'
import { PermissionSubject } from '@/lib/permissions'
import { accessFor } from '@/lib/viewer-access'
import { type AuthContext, withAuth } from '@/lib/with-auth'
import { getWhatsNewFeed } from '../Lib/feed.server'
import { WHATS_NEW_PAGE_SIZE } from '../Lib/paging'
import { selectEntries } from '../Lib/select'

/**
 * The screens this person can open, by the same rule the signed-in layout
 * uses for the sidebar: full access sees everything, a member sees what their
 * role can read, and a member without a role sees nothing.
 */
async function readableSubjects(ctx: AuthContext): Promise<string[]> {
  const access = await accessFor(ctx)
  return Object.values(PermissionSubject).filter((subject) => access.reads(subject))
}

/**
 * The next page of highlights for the panel, from where the reader has
 * scrolled to. Read from the list this server already holds, so scrolling
 * never sends anything to torqvoice.com, and narrowed for this person
 * exactly as the first page was.
 */
export async function loadMoreWhatsNew(offset: unknown) {
  return withAuth(
    async (ctx) => {
      const from = z.number().int().min(0).max(1000).parse(offset)
      if (!isCloudMode()) return { entries: [], hasMore: false }
      const all = selectEntries(await getWhatsNewFeed(await getLocale()), {
        appVersion: process.env.APP_VERSION || 'development',
        cloud: true,
        visibleSubjects: await readableSubjects(ctx),
      })
      return {
        entries: all.slice(from, from + WHATS_NEW_PAGE_SIZE),
        hasMore: all.length > from + WHATS_NEW_PAGE_SIZE,
      }
    },
    { allowDuringRestore: true }
  )
}
