'use client'

import { Ban, Check, ClockAlert, MessageSquare, Wrench, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { respondToPortalQuote } from '../../Actions/respondToPortalQuote'
import type { CustomerQuoteState } from '../../Lib/quoteVisibility'
import {
  PortalButton,
  PortalField,
  PortalNotice,
  PortalPanel,
  PortalSectionLabel,
  PortalTextarea,
} from '../Ui'

type Answer = 'accepted' | 'changes_requested' | 'rejected'

/**
 * The customer's answer to a quote, on the quote itself: accept it, ask for
 * changes with a few words on what, or say no thanks, with a reason only if
 * they want to give one. Accepting is confirmed once, since it
 * tells the workshop to go ahead: the buttons turn into the question with
 * "Yes, accept" in their place (no dialog, so it keeps the portal's theme).
 * Once answered, the answer stands in place of the buttons, also when the
 * page is opened again later; so does the reason, on a quote that can no
 * longer be answered. After asking for changes the customer can still accept
 * the quote as it is, or turn it down.
 */
export function PortalQuoteAnswer({
  quoteId,
  state,
  stillValid,
  version,
  validUntil,
}: {
  quoteId: string
  /** Where the quote stands for the customer. The buttons show while it waits. */
  state: CustomerQuoteState
  /** Its last valid day has not passed. */
  stillValid: boolean
  /** The quote as this page shows it; the answer brings it back. */
  version: string
  /** The last valid day, as the workshop writes it. */
  validUntil: string | null
}) {
  const t = useTranslations('portal.quoteDetail')
  const tShare = useTranslations('share.quote')
  const router = useRouter()
  const messageId = useId()
  const [answered, setAnswered] = useState<Answer | null>(null)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'idle' | 'confirming' | 'asking' | 'declining'>('idle')
  const [problem, setProblem] = useState<'failed' | 'changed' | null>(null)
  const [message, setMessage] = useState('')
  const [reason, setReason] = useState('')

  const send = async (answer: Answer) => {
    setBusy(true)
    setProblem(null)
    const result = await respondToPortalQuote({
      quoteId,
      answer,
      version,
      message:
        answer === 'changes_requested' ? message : answer === 'rejected' ? reason : undefined,
    }).catch(() => ({ success: false as const, data: undefined }))
    setBusy(false)
    const changed = !!result.data && 'changed' in result.data
    if (!result.success || changed) {
      // The server's reason is English; the customer reads their own language.
      // What they wrote stays. The page is read again: if the quote changed,
      // was answered elsewhere or is a job by now, it shows that instead.
      setProblem(changed ? 'changed' : 'failed')
      if (answer === 'accepted') setMode('idle')
      router.refresh()
      return
    }
    setAnswered(answer)
    setMode('idle')
    setMessage('')
    setReason('')
    // The status beside the title, and the lists this quote sits in.
    router.refresh()
  }

  const problemNotice = problem && (
    <PortalNotice tone="danger" role="alert">
      {problem === 'changed' ? tShare('changedMeanwhile') : t('answerFailed')}
    </PortalNotice>
  )

  const confirm = (
    <div className="mt-4 flex flex-col gap-3">
      <p className="text-[15px]">
        <span className="font-semibold">{t('confirmAcceptTitle')}</span>{' '}
        <span className="p-muted">{t('confirmAcceptBody')}</span>
      </p>
      <div className="flex flex-col gap-2.5">
        <PortalButton variant="accent" block pending={busy} onClick={() => send('accepted')}>
          {t('confirmAcceptYes')}
        </PortalButton>
        <PortalButton block disabled={busy} onClick={() => setMode('idle')}>
          {t('cancel')}
        </PortalButton>
      </div>
    </div>
  )

  const acceptButton = (
    <PortalButton
      variant="accent"
      block
      onClick={() => {
        setProblem(null)
        setMode('confirming')
      }}
    >
      <Check className="h-[18px] w-[18px] shrink-0" aria-hidden />
      {t('accept')}
    </PortalButton>
  )

  const declineButton = (
    <PortalButton
      variant="ghost"
      block
      onClick={() => {
        setProblem(null)
        setMode('declining')
      }}
    >
      <X className="h-[18px] w-[18px] shrink-0" aria-hidden />
      {t('decline')}
    </PortalButton>
  )

  // Asked once more before it is sent, like accepting. The reason is theirs to
  // give or leave out.
  const declineForm = (
    <div className="mt-4 flex flex-col gap-3">
      <p className="text-[15px]">
        <span className="font-semibold">{t('confirmDeclineTitle')}</span>{' '}
        <span className="p-muted">{t('confirmDeclineBody')}</span>
      </p>
      <PortalField label={t('declineReason')} htmlFor={`${messageId}-reason`}>
        <PortalTextarea
          id={`${messageId}-reason`}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={2}
          maxLength={2000}
          placeholder={t('declinePlaceholder')}
        />
      </PortalField>
      {problemNotice}
      <div className="flex flex-col gap-2.5">
        <PortalButton variant="strong" block pending={busy} onClick={() => send('rejected')}>
          {t('confirmDeclineYes')}
        </PortalButton>
        <PortalButton
          block
          disabled={busy}
          onClick={() => {
            setMode('idle')
            setReason('')
            setProblem(null)
          }}
        >
          {t('cancel')}
        </PortalButton>
      </div>
    </div>
  )

  const current = answered ?? state
  if (current !== 'waiting') {
    const {
      icon: Icon,
      title,
      body,
    } = {
      accepted: { icon: Check, title: t('acceptedTitle'), body: t('acceptedBody') },
      changes_requested: { icon: MessageSquare, title: t('changesTitle'), body: t('changesBody') },
      rejected: {
        icon: Ban,
        title: answered ? t('declinedTitle') : tShare('rejectedTitle'),
        body: answered ? t('declinedBody') : tShare('rejectedBody'),
      },
      expired: {
        icon: ClockAlert,
        title: tShare('expiredTitle'),
        // A quote the workshop closed early has a last day still to come.
        body:
          validUntil && !stillValid
            ? tShare('expiredBody', { date: validUntil })
            : tShare('expiredBodyNoDate'),
      },
      converted: { icon: Wrench, title: tShare('convertedTitle'), body: tShare('convertedBody') },
    }[current]
    return (
      <PortalPanel tone="soft">
        <div role="status">
          <p className="flex items-center gap-2 text-base font-semibold">
            <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
            {title}
          </p>
          <p className="p-muted mt-1 text-[15px]">{body}</p>
        </div>
        {/* Settled by phone, or changed since by the workshop: a yes or a no is
            still open to whoever asked for changes. Not in the moment they
            asked, when there is nothing new to accept. */}
        {current === 'changes_requested' &&
          !answered &&
          stillValid &&
          (mode === 'confirming' ? (
            confirm
          ) : mode === 'declining' ? (
            declineForm
          ) : (
            <div className="mt-4 flex flex-col gap-3 border-t pt-4">
              {problemNotice}
              <p className="text-[15px]">{tShare('acceptAnyway')}</p>
              {acceptButton}
              {declineButton}
            </div>
          ))}
      </PortalPanel>
    )
  }

  return (
    <PortalPanel aria-labelledby={`${messageId}-title`}>
      <PortalSectionLabel id={`${messageId}-title`}>{t('answerLabel')}</PortalSectionLabel>
      <p className="mt-1.5 text-base font-semibold">{t('answerTitle')}</p>

      {mode === 'asking' ? (
        <div className="mt-4 flex flex-col gap-3">
          <PortalField label={t('changesLabel')} htmlFor={messageId}>
            <PortalTextarea
              id={messageId}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              rows={3}
              maxLength={2000}
              placeholder={t('changesPlaceholder')}
            />
          </PortalField>
          {problemNotice}
          <div className="flex flex-col gap-2.5">
            <PortalButton
              variant="accent"
              block
              pending={busy}
              disabled={!message.trim()}
              onClick={() => send('changes_requested')}
            >
              {t('sendChanges')}
            </PortalButton>
            <PortalButton
              block
              disabled={busy}
              onClick={() => {
                setMode('idle')
                setMessage('')
                setProblem(null)
              }}
            >
              {t('cancel')}
            </PortalButton>
          </div>
        </div>
      ) : mode === 'confirming' ? (
        confirm
      ) : mode === 'declining' ? (
        declineForm
      ) : (
        <div className="mt-4 flex flex-col gap-2.5">
          {problemNotice}
          {acceptButton}
          <PortalButton
            block
            onClick={() => {
              setProblem(null)
              setMode('asking')
            }}
          >
            <MessageSquare className="h-[18px] w-[18px] shrink-0" aria-hidden />
            {t('askChanges')}
          </PortalButton>
          {declineButton}
        </div>
      )}
    </PortalPanel>
  )
}
