'use client'

import { useTranslations } from 'next-intl'
import {
  ConfirmFrame,
  ConfirmFrameAction,
  ConfirmFrameCancel,
  ConfirmFrameText,
} from '@/components/confirm-dialog'
import { cn } from '@/lib/utils'

/**
 * The one sentence every part of a job says once its invoice is finished.
 *
 * A paid or locked invoice keeps what it said, so a change made on the job
 * afterwards (a mark, a photo, a switch about what prints) does not reach it.
 * Tools that keep working on such a job show this instead of wording of
 * their own, so the rule reads the same everywhere.
 */
export function SentCopyNote({
  sentAt,
  className,
}: {
  /** When the invoice's copy was taken; nothing is drawn while it follows the job. */
  sentAt: string | Date | null | undefined
  className?: string
}) {
  const t = useTranslations('common.sentCopy')
  if (!sentAt) return null
  return (
    <p data-testid="sent-copy-note" className={cn('text-xs text-muted-foreground', className)}>
      {t('note')}
    </p>
  )
}

/**
 * Asked before a change the finished invoice will not show: it is kept on
 * the job only. The same question for every tool, so the rule reads the same
 * wherever it applies.
 */
export function SentCopyConfirm({
  open,
  onConfirm,
  onCancel,
}: {
  open: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const t = useTranslations('common.sentCopy')
  return (
    <ConfirmFrame
      open={open}
      onDismiss={onCancel}
      title={t('confirmTitle')}
      footer={
        <>
          <ConfirmFrameCancel>{t('cancel')}</ConfirmFrameCancel>
          <ConfirmFrameAction onClick={onConfirm}>{t('confirm')}</ConfirmFrameAction>
        </>
      }
    >
      <ConfirmFrameText>
        <p>{t('confirmBody')}</p>
      </ConfirmFrameText>
    </ConfirmFrame>
  )
}
