'use client'

import { SectionFrame } from '@/components/section-frame'
import { useState } from 'react'
import { Link2, Copy, Check, ExternalLink, Link2Off, Trash2, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { useConfirm } from '@/components/confirm-dialog'
import { useCopy } from '@/components/copy-value'
import { ShareExpiryLine } from '@/features/share-links/Components/ShareExpiryControl'
import { useFormatDate } from '@/lib/use-format-date'

interface SharedLinkCardProps {
  /** The document the link belongs to; with it the card shows when the link expires. */
  documentId?: string
  publicToken: string
  organizationId: string
  type: 'quote' | 'invoice'
  sharedAt: Date | null
  viewCount: number
  lastViewedAt: Date | null
  /** Revokes the link and says whether the server did; false keeps the card. */
  onRevoke?: () => Promise<boolean>
}

export function SharedLinkCard({
  documentId,
  publicToken,
  organizationId,
  type,
  sharedAt,
  viewCount,
  lastViewedAt,
  onRevoke,
}: SharedLinkCardProps) {
  const t = useTranslations(type === 'quote' ? 'quotes' : 'service')
  const tc = useTranslations('common')
  const confirm = useConfirm()
  // The workshop's own zone and formats, so the server's render and the
  // browser's agree instead of each printing its own clock.
  const { formatDate, formatDateTime } = useFormatDate()
  const [revoking, setRevoking] = useState(false)

  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL || (typeof window !== 'undefined' ? window.location.origin : '')
  const publicUrl = `${baseUrl}/share/${type === 'quote' ? 'quote' : 'invoice'}/${organizationId}/${publicToken}`

  const { copied, copy } = useCopy(publicUrl)

  // A refusal leaves the link working, and a request that got no answer may
  // or may not have revoked it, so the card says the revoke could not be
  // confirmed rather than letting the workshop think the link is gone.
  const handleRevoke = async () => {
    if (!onRevoke || revoking) return
    const ok = await confirm({
      title: tc('shareLink.turnOffTitle'),
      description: tc('shareLink.turnOffDescription'),
      confirmLabel: tc('shareLink.turnOff'),
      icon: Link2Off,
      destructive: true,
    })
    if (!ok) return
    setRevoking(true)
    const revoked = await onRevoke().catch(() => false)
    if (!revoked) toast.error(tc('shareLink.revokeFailed'))
    setRevoking(false)
  }

  const hasViews = viewCount > 0

  const revokeButton = onRevoke ? (
    <button
      type="button"
      onClick={handleRevoke}
      disabled={revoking}
      title={tc('shareLink.turnOff')}
      aria-label={tc('shareLink.turnOff')}
      className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
    >
      {revoking ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Trash2 className="h-3.5 w-3.5" />
      )}
    </button>
  ) : null

  return (
    <SectionFrame
      className="rounded-lg border p-3 space-y-2"
      icon={Link2}
      title={t('sidebar.sharedLink.title')}
      action={revokeButton}
      contentClassName="space-y-2"
      header={
        <div className="flex items-center gap-2">
          <Link2 className="h-3.5 w-3.5 text-muted-foreground" />
          <h3 className="flex-1 text-sm font-semibold">{t('sidebar.sharedLink.title')}</h3>
          {revokeButton}
        </div>
      }
    >
      {/* Public URL with copy */}
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1 truncate rounded-md bg-muted/50 px-2.5 py-1.5 font-mono text-xs text-muted-foreground">
          {publicUrl}
        </div>
        <button
          type="button"
          onClick={copy}
          aria-label={t('sidebar.sharedLink.copyLink')}
          className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-500" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* A quote counts every opening as the customer's, so only an invoice
          offers the workshop a look. */}
      {type === 'invoice' && (
        <a
          href={publicUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          {tc('shareLink.preview')}
        </a>
      )}

      {/* Shared date */}
      {sharedAt && (
        <p className="text-xs text-muted-foreground">
          {t('sidebar.sharedLink.sharedOn', { date: formatDate(sharedAt) })}
        </p>
      )}

      {documentId && <ShareExpiryLine kind={type} id={documentId} token={publicToken} />}

      {/* View status */}
      <div className="flex items-center gap-1.5">
        <span
          className={`inline-block h-2 w-2 rounded-full ${
            hasViews ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-gray-600'
          }`}
        />
        {hasViews ? (
          <span className="text-xs text-muted-foreground">
            {t('sidebar.sharedLink.viewedTimes', { count: viewCount })}
            {lastViewedAt && (
              <>
                {' · '}
                {t('sidebar.sharedLink.lastViewed', { date: formatDateTime(lastViewedAt) })}
              </>
            )}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">{t('sidebar.sharedLink.notViewed')}</span>
        )}
      </div>
    </SectionFrame>
  )
}
