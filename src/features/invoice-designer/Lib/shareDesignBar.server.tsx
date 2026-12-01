import 'server-only'

import type { ReactNode } from 'react'
import { createTranslator } from 'next-intl'
import { headers } from 'next/headers'
import { defaultLocale } from '@/i18n/config'
import { requesterLocale } from '@/i18n/locale-from-request'
import { formatDate } from '@/lib/format'
import { ShareDesignBar } from '../Components/ShareDesignBar'
import { type DesignerRecordType, mayReadDesignerRecord, mayUseDesigner } from './designerAccess'

/** Which design a shared document prints with, for the workshop reading its own page. */
export interface SharedDocumentDesign {
  type: DesignerRecordType
  recordId: string
  /**
   * Set only when the look is really frozen: a document issued before that
   * existed prints live and is not locked. `at` is when it was issued or
   * completed, or null for a completed inspection that was opened again.
   */
  locked: { at: Date | null } | null
  /** The saved design an open document prints with, or null for the default. */
  designName?: string | null
}

type T = (key: string, values?: Record<string, string>) => string

async function translator(): Promise<{ t: T; locale: string }> {
  // The language of whoever is reading, not the document's: the page around
  // it speaks the customer's.
  const locale = (await requesterLocale()) ?? defaultLocale
  const messages = (await import(`../../../../messages/${locale}/share.json`)).default
  const t = createTranslator({
    locale,
    messages: { share: messages },
    namespace: 'share.designBar',
  } as Parameters<typeof createTranslator>[0]) as unknown as T
  return { t, locale }
}

/**
 * The bar over a shared document, for a signed-in member of the workshop it
 * belongs to, and nothing at all for anyone else: it is decided here, on the
 * server, so a customer's page carries no trace of it.
 *
 * The workshop has to be the one the member is acting in, because that is the
 * one the designer opens. `describe` is asked only once there is somebody to
 * tell. A lookup that fails costs the bar and never the customer's page.
 */
export async function shareDesignBar(
  organizationId: string,
  describe: () => Promise<SharedDocumentDesign>
): Promise<ReactNode> {
  try {
    // A customer who has never signed in anywhere costs nothing.
    if (!(await headers()).get('cookie')) return null

    const { getCachedSession, getCachedMembership } = await import('@/lib/cached-session')
    const session = await getCachedSession()
    if (!session?.user?.id) return null
    const membership = await getCachedMembership(session.user.id)
    if (!membership || membership.organizationId !== organizationId) return null

    const [{ getLayoutData }, { getFeatures }, { workshopTimeZone }] = await Promise.all([
      import('@/lib/get-layout-data'),
      import('@/lib/features'),
      import('@/lib/workshop-timezone'),
    ])
    const [viewer, features, design, { t, locale }] = await Promise.all([
      getLayoutData(),
      getFeatures(organizationId),
      describe(),
      translator(),
    ])
    if (viewer.status !== 'ok' || viewer.organizationId !== organizationId) return null

    const { type, recordId, locked, designName } = design
    const mayOpen =
      features.customTemplates &&
      mayUseDesigner(viewer.role, membership) &&
      mayReadDesignerRecord(viewer.role, membership, type)

    let title: string
    let body: string
    if (locked) {
      title = t(`${type}.locked`)
      body = locked.at
        ? t(`${type}.lockedBody`, {
            date: formatDate(locked.at, viewer.dateFormat, await workshopTimeZone(organizationId)),
          })
        : t(`${type}.reopenedBody`)
    } else {
      title = designName ? t(`${type}.own`, { design: designName }) : t(`${type}.default`)
      body = t('live')
    }

    return (
      <ShareDesignBar
        locked={Boolean(locked)}
        title={title}
        body={body}
        audience={{ wide: t('customersDont'), narrow: t('onlyWorkshop') }}
        open={
          mayOpen
            ? {
                label: t('open'),
                href: `/invoice-designer?doc=${type}&record=${encodeURIComponent(recordId)}`,
              }
            : null
        }
        locale={locale}
      />
    )
  } catch (error) {
    console.error('[share] Could not show the design bar:', error)
    return null
  }
}
