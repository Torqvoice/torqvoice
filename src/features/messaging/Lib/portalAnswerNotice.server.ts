import 'server-only'

import { getTranslations } from 'next-intl/server'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { getAppBaseUrl } from '@/lib/app-url'
import { db } from '@/lib/db'

/**
 * What a customer is sent when the workshop has answered in the portal, in
 * the workshop's language. The answer itself is not in it: it is read in the
 * portal, where the customer writes back, and reading it there is what the
 * workshop's "Seen" and the next notice go by.
 */
export async function portalAnswerNotice(
  organizationId: string
): Promise<{ subject: string; body: string }> {
  const [org, locale] = await Promise.all([
    db.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, portalSlug: true },
    }),
    resolveDocumentLocale(organizationId),
  ])
  const t = await getTranslations({ locale, namespace: 'portal.notices' })
  const workshop = org?.name ?? ''
  const link = `${getAppBaseUrl()}/portal/${org?.portalSlug || organizationId}/messages`
  return { subject: t('answerSubject', { workshop }), body: t('answerBody', { workshop, link }) }
}
