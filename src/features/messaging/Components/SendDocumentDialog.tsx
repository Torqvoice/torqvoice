'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Check, Copy, Link2, Loader2, Mail, MessageCircle, MessageSquare, Send } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { handleGated } from '@/components/upgrade-gate'
import { useAttachPdf } from '@/features/email/Components/AttachPdfOption'
import { track } from '@/lib/analytics'
import type { GatedFeature } from '@/lib/with-auth'
import type { ShareChannelStatus } from '../Actions/getShareChannels'
import { sendInspectionLink, sendInvoiceLink, sendQuoteLink } from '../Actions/sendDocumentLink'
import {
  canRevealRequiredMeters,
  revealRequiredMeters,
} from '@/features/meters/Lib/requiredMetersReveal'
import { useShareChannels, useWhatsappReach } from '../Lib/useShareChannels'
import {
  EInvoiceSendRow,
  type EInvoiceRowState,
  useEInvoiceChannel,
} from '@/features/einvoice/Components/EInvoiceSendRow'
import { sendEInvoice } from '@/features/einvoice/Actions/eInvoiceActions'
import { useReasonText } from '@/features/einvoice/Components/useReasonText'

export type SendDocumentKind = 'quote' | 'invoice' | 'inspection'

type SendResult = {
  success: boolean
  error?: string
  gated?: GatedFeature
  /** An invoice held back for readings the workshop requires on the job. */
  requiredMeters?: { vehicleMeterId: string }[]
}

interface SendDocumentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  kind: SendDocumentKind
  documentId: string
  /** The document's link when it already has one, shown with a copy button. */
  shareUrl?: string | null
  customer?: {
    id: string
    name: string
    email: string | null
    phone: string | null
  } | null
  /** The page's own email action: each document builds its mail differently. */
  sendEmail: (to: string, message: string | undefined, attachPdf: boolean) => Promise<SendResult>
  /** Called once the document has actually gone out on at least one channel. */
  onSent?: () => void
  /**
   * Called whenever an e-invoice send was recorded on the job, whatever its
   * outcome (sent, refused by the access point, or uncertain), so the job's
   * e-invoice lines can be read again.
   */
  onEInvoiceRecorded?: () => void
  /**
   * Opened to send by email after an e-invoice did not go: email starts
   * ticked and the e-invoice unticked, even for a buyer who takes them.
   */
  preferEmail?: boolean
}

const SEND_LINK = {
  quote: sendQuoteLink,
  invoice: sendInvoiceLink,
  inspection: sendInspectionLink,
} as const

const TITLE = {
  quote: 'titleQuote',
  invoice: 'titleInvoice',
  inspection: 'titleInspection',
} as const

/**
 * The one place a quote, an invoice or an inspection is sent from.
 *
 * Every channel carries the same thing, the document's link, so they sit in
 * one dialog as rows to tick. Each row's address or number starts as the
 * customer's and can be typed over, because a car often arrives before its
 * owner's details do. A channel the workshop has not set up is still shown,
 * disabled, with what to do about it.
 */
export function SendDocumentDialog({
  open,
  onOpenChange,
  kind,
  documentId,
  shareUrl,
  customer,
  sendEmail,
  onSent,
  onEInvoiceRecorded,
  preferEmail = false,
}: SendDocumentDialogProps) {
  const t = useTranslations('common.sendDocument')
  const ts = useTranslations('common.shareLink')
  const tb = useTranslations('common.buttons')
  const te = useTranslations('einvoice')
  const reasonText = useReasonText()
  const channels = useShareChannels(open)
  // Only an invoice goes as an e-invoice; the row is not there for the others.
  const { channel: einvoiceChannel, reload: reloadEInvoice } = useEInvoiceChannel(
    open && kind === 'invoice',
    documentId
  )
  const [einvoice, setEInvoice] = useState<EInvoiceRowState>({
    on: false,
    reference: '',
    attachPdf: true,
  })

  const [emailOn, setEmailOn] = useState(false)
  const [email, setEmail] = useState('')
  const [attachPdf, setAttachPdf] = useAttachPdf(open)
  const [smsOn, setSmsOn] = useState(false)
  const [smsTo, setSmsTo] = useState('')
  const [whatsappOn, setWhatsappOn] = useState(false)
  const [whatsappTo, setWhatsappTo] = useState('')
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [copied, setCopied] = useState(false)
  // The boxes a refusal named, shown once the dialog has closed for them.
  const metersToReveal = useRef<{ vehicleMeterId: string }[] | null>(null)
  // Read when the answer comes back: the person may have closed it meanwhile.
  const openRef = useRef(open)
  openRef.current = open

  // Filled from the customer each time the dialog opens, so a number typed
  // for one send is not still there for the next.
  const customerEmail = customer?.email ?? ''
  const customerPhone = customer?.phone ?? ''
  useEffect(() => {
    if (!open) return
    setEmail(customerEmail)
    setEmailOn(customerEmail !== '')
    setSmsTo(customerPhone)
    setSmsOn(false)
    setWhatsappTo(customerPhone)
    setWhatsappOn(false)
    setMessage('')
  }, [open, customerEmail, customerPhone])

  // A buyer who receives e-invoices gets the invoice that way, and the email
  // starts unticked so the same invoice does not reach their books twice.
  // Opened to send by email instead, the choice is left as asked.
  const einvoiceReady = einvoiceChannel?.state === 'ready'
  useEffect(() => {
    if (einvoiceChannel?.state !== 'ready') return
    setEInvoice({
      on: !preferEmail,
      reference: einvoiceChannel.reference,
      attachPdf: einvoiceChannel.attachPdf,
    })
    if (!preferEmail) setEmailOn(false)
  }, [einvoiceChannel, preferEmail])

  const emailReady = channels?.email === 'ready'
  const smsReady = channels?.sms === 'ready'
  const whatsappSetUp = channels?.whatsapp === 'ready'
  // WhatsApp's 24 hour rule can be checked ahead only for the customer's own
  // number, where the conversation is on file. A typed number is tried, and
  // WhatsApp's answer is shown if it refuses.
  const toCustomerNumber = customerPhone !== '' && whatsappTo.trim() === customerPhone
  const whatsappReach = useWhatsappReach(open && whatsappSetUp && toCustomerNumber, customer?.id)
  const whatsappBlocked = toCustomerNumber && whatsappReach === false
  const whatsappReady = whatsappSetUp && !whatsappBlocked

  const wantsEmail = emailReady && emailOn && email.trim() !== ''
  const wantsSms = smsReady && smsOn && smsTo.trim() !== ''
  const wantsWhatsapp = whatsappReady && whatsappOn && whatsappTo.trim() !== ''
  const wantsEInvoice = einvoiceReady && einvoice.on && einvoice.reference.trim() !== ''
  // Ticked without its reference, the e-invoice would be left out without a
  // word while the other channels go: nothing is sent until it has one or is
  // unticked, and the field is marked.
  const einvoiceIncomplete = einvoiceReady && einvoice.on && einvoice.reference.trim() === ''
  // The same goes for a ticked channel with nobody to send to.
  const emailIncomplete = emailReady && emailOn && email.trim() === ''
  const smsIncomplete = smsReady && smsOn && smsTo.trim() === ''
  const whatsappIncomplete = whatsappReady && whatsappOn && whatsappTo.trim() === ''
  const canSend =
    !einvoiceIncomplete &&
    !emailIncomplete &&
    !smsIncomplete &&
    !whatsappIncomplete &&
    (wantsEmail || wantsSms || wantsWhatsapp || wantsEInvoice)

  const handleCopy = () => {
    if (!shareUrl) return
    navigator.clipboard.writeText(shareUrl)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSend || sending) return
    setSending(true)

    const sent: string[] = []
    let failed = false
    // Readings the workshop requires on the job, named by a refusal. Every
    // channel asks the same of the same invoice, so the rest are not tried.
    let missingMeters: { vehicleMeterId: string }[] | null = null
    // An action that cannot reach the server throws instead of answering, and
    // is told like any other failure so the other channels still get their go.
    const settle = (result: SendResult | null, done: string, fallback: string) => {
      if (result?.success) {
        sent.push(done)
        return true
      }
      failed = true
      if (!result || !handleGated(result)) toast.error(result?.error || fallback)
      if (kind === 'invoice' && result?.requiredMeters?.length)
        missingMeters = result.requiredMeters
      return false
    }

    if (wantsEInvoice) {
      const result = await sendEInvoice({
        recordId: documentId,
        buyerReference: einvoice.reference.trim(),
        attachPdf: einvoice.attachPdf,
      }).catch(() => null)
      const outcome = result?.success ? result.data : null
      // A row was written whatever came of it: the job shows how it went.
      if (outcome?.outcome === 'sent') onEInvoiceRecorded?.()
      if (
        outcome?.outcome === 'sent' &&
        (outcome.status === 'sending' || outcome.status === 'delivered')
      ) {
        sent.push(
          te('send.sent', {
            name: einvoiceChannel?.state === 'ready' ? einvoiceChannel.buyerName : '',
          })
        )
        setEInvoice((v) => ({ ...v, on: false }))
        reloadEInvoice()
      } else {
        failed = true
        if (outcome?.outcome === 'sent' && outcome.status === 'uncertain') {
          toast.error(te('send.uncertain', { reason: reasonText(outcome.detail) }))
          reloadEInvoice()
        } else if (outcome?.outcome === 'sent') {
          toast.error(te('send.refusedByAccessPoint', { reason: reasonText(outcome.detail) }))
        } else if (outcome?.outcome === 'refused') {
          toast.error(te(`problems.${outcome.problem}`))
        } else if (!result || !handleGated(result)) {
          toast.error(result?.error || te('send.failed'))
        }
        // Held back for readings the job requires: the same flow as the
        // other channels, which are then not tried.
        if (!result?.success && result?.requiredMeters?.length)
          missingMeters = result.requiredMeters
      }
    }
    if (wantsEmail && !missingMeters) {
      const result = await sendEmail(email.trim(), message.trim() || undefined, attachPdf).catch(
        () => null
      )
      if (settle(result, t('emailSent'), t('failedEmail'))) {
        track('document:email_send', { document: kind })
        setEmailOn(false)
      }
    }
    if (wantsSms && !missingMeters) {
      const result = await SEND_LINK[kind]({
        id: documentId,
        channel: 'sms',
        to: smsTo.trim(),
      }).catch(() => null)
      if (settle(result, t('smsSent'), t('failedSms'))) setSmsOn(false)
    }
    if (wantsWhatsapp && !missingMeters) {
      const result = await SEND_LINK[kind]({
        id: documentId,
        channel: 'whatsapp',
        to: whatsappTo.trim(),
      }).catch(() => null)
      if (settle(result, ts('whatsappSent'), ts('failedWhatsapp'))) setWhatsappOn(false)
    }

    if (sent.length > 0) {
      toast.success(sent.join(' & '))
      onSent?.()
    }
    setSending(false)
    // Done once everything ticked has gone. A channel that failed stays ticked
    // and the dialog stays open, so it can be tried again.
    if (sent.length > 0 && !failed) onOpenChange(false)
    // Held back for readings: with sending over, the dialog closes to show
    // their boxes, which take the focus once it has gone (onCloseAutoFocus);
    // open, it holds the focus inside itself. On a page without the boxes it
    // stays open with the message. Closed by the person while it was sending,
    // they have moved on: the boxes are marked and the cursor left alone.
    else if (missingMeters && !openRef.current) {
      revealRequiredMeters(documentId, missingMeters, { focus: false })
    } else if (missingMeters && canRevealRequiredMeters(documentId)) {
      metersToReveal.current = missingMeters
      onOpenChange(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md"
        onCloseAutoFocus={(event) => {
          const meters = metersToReveal.current
          if (!meters) return
          metersToReveal.current = null
          // The focus goes to the first empty box, not back to the button.
          event.preventDefault()
          revealRequiredMeters(documentId, meters, { focus: true })
        }}
      >
        <form onSubmit={handleSend} className="contents">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="h-5 w-5" />
              {t(TITLE[kind])}
            </DialogTitle>
            <DialogDescription>
              {/* Only the e-invoice ticked: no link goes anywhere, so the usual line would be wrong. */}
              {einvoiceReady && einvoice.on && !emailOn && !smsOn && !whatsappOn
                ? te('send.descriptionOnly')
                : t('description')}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-3 rounded-lg border p-3">
              {kind === 'invoice' && (
                <EInvoiceSendRow
                  channel={einvoiceChannel}
                  value={
                    einvoiceIncomplete && (emailOn || smsOn || whatsappOn)
                      ? { ...einvoice, touched: true }
                      : einvoice
                  }
                  onChange={setEInvoice}
                  onRetry={reloadEInvoice}
                />
              )}
              <ChannelRow
                id="send-email"
                icon={<Mail className="h-3.5 w-3.5" />}
                label={t('email')}
                checked={emailOn}
                onCheckedChange={setEmailOn}
                status={channels?.email}
                isCloud={channels?.isCloud ?? false}
                value={email}
                onValueChange={setEmail}
                // Checked as an address only while it is one being sent to: an
                // unticked row must not hold up the other channels.
                inputType={emailOn ? 'email' : 'text'}
                inputLabel={t('emailAddress')}
                placeholder={t('emailPlaceholder')}
                missing={emailIncomplete ? t('needsEmail') : null}
              >
                <div className="flex items-center gap-2 pl-6">
                  <Checkbox
                    id="send-attach-pdf"
                    checked={attachPdf}
                    onCheckedChange={(v) => setAttachPdf(v === true)}
                    disabled={!emailReady || !emailOn}
                  />
                  <Label
                    htmlFor="send-attach-pdf"
                    className={`text-sm ${emailReady && emailOn ? '' : 'text-muted-foreground/50'}`}
                  >
                    {t('attachPdf')}
                  </Label>
                </div>
                {einvoiceReady && einvoice.on && !emailOn && (
                  <p className="pl-6 text-xs text-muted-foreground">{te('send.emailOffHint')}</p>
                )}
                {einvoiceReady && einvoice.on && emailOn && (
                  <p className="pl-6 text-xs text-amber-700 dark:text-amber-400">
                    {te('send.bothWarning')}
                  </p>
                )}
              </ChannelRow>
              <ChannelRow
                id="send-sms"
                icon={<MessageSquare className="h-3.5 w-3.5" />}
                label={t('sms')}
                checked={smsOn}
                onCheckedChange={setSmsOn}
                status={channels?.sms}
                isCloud={channels?.isCloud ?? false}
                value={smsTo}
                onValueChange={setSmsTo}
                inputType="tel"
                inputLabel={t('smsNumber')}
                placeholder={t('phonePlaceholder')}
                missing={smsIncomplete ? t('needsNumber', { channel: t('sms') }) : null}
              />
              <ChannelRow
                id="send-whatsapp"
                icon={<MessageCircle className="h-3.5 w-3.5" />}
                label={ts('whatsapp')}
                checked={whatsappOn}
                onCheckedChange={setWhatsappOn}
                status={channels?.whatsapp}
                isCloud={channels?.isCloud ?? false}
                value={whatsappTo}
                onValueChange={setWhatsappTo}
                inputType="tel"
                inputLabel={t('whatsappNumber')}
                placeholder={t('phonePlaceholder')}
                missing={whatsappIncomplete ? t('needsNumber', { channel: ts('whatsapp') }) : null}
                blockedReason={whatsappBlocked ? ts('whatsappWindowClosed') : null}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="send-message">{t('message')}</Label>
              <Textarea
                id="send-message"
                placeholder={t('messagePlaceholder')}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={2}
                disabled={!wantsEmail}
              />
            </div>

            {shareUrl && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Link2 className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate font-mono" title={shareUrl}>
                  {shareUrl}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={handleCopy}
                  aria-label={t('copyLink')}
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {tb('cancel')}
            </Button>
            <Button type="submit" disabled={sending || !canSend}>
              {sending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-2 h-4 w-4" />
              )}
              {t('send')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface ChannelRowProps {
  id: string
  icon: ReactNode
  /** The channel's name as the workshop knows it: "SMS". */
  label: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  /** Undefined while the dialog is still asking. */
  status: ShareChannelStatus | undefined
  isCloud: boolean
  value: string
  onValueChange: (value: string) => void
  inputType: 'email' | 'tel' | 'text'
  inputLabel: string
  placeholder: string
  /** Why this recipient cannot be reached on a channel that otherwise works. */
  blockedReason?: string | null
  /** Said when the channel is ticked and the box is empty: nothing is sent until one of them changes. */
  missing?: string | null
  children?: ReactNode
}

/**
 * One channel: a tick, its name and who it goes to.
 *
 * Always drawn. A channel the workshop has not set up is disabled and says
 * what to do about it, with the way there: hidden, nobody found out that a
 * quote or an invoice could go out by text at all.
 */
function ChannelRow({
  id,
  icon,
  label,
  checked,
  onCheckedChange,
  status,
  isCloud,
  value,
  onValueChange,
  inputType,
  inputLabel,
  placeholder,
  blockedReason,
  missing,
  children,
}: ChannelRowProps) {
  const t = useTranslations('common.shareLink')
  const tl = useTranslations('settings.featureLocked')

  const ready = status === 'ready'
  const usable = ready && !blockedReason
  const hintId = `${id}-hint`
  const hasHint =
    status === 'not_connected' ||
    status === 'not_in_plan' ||
    status === 'turned_off' ||
    !!blockedReason

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          checked={usable && checked}
          onCheckedChange={(v) => onCheckedChange(v === true)}
          disabled={!usable}
          aria-describedby={hasHint ? hintId : undefined}
        />
        <Label
          htmlFor={id}
          className={`flex w-24 shrink-0 items-center gap-1.5 text-sm ${usable ? '' : 'text-muted-foreground/50'}`}
        >
          {icon}
          {label}
        </Label>
        <Input
          type={inputType}
          value={value}
          onChange={(e) => {
            onValueChange(e.target.value)
            // Typing who it goes to is choosing the channel. Judged on the
            // channel alone: a block on the old recipient says nothing about
            // the one being typed.
            if (ready && e.target.value.trim() !== '') onCheckedChange(true)
          }}
          placeholder={placeholder}
          id={`${id}-to`}
          aria-label={inputLabel}
          disabled={!ready}
          aria-invalid={missing ? true : undefined}
          aria-describedby={missing ? `${id}-missing` : undefined}
          className="h-8 min-w-0 flex-1"
        />
      </div>
      {missing && (
        <p id={`${id}-missing`} role="alert" className="pl-6 text-xs text-destructive">
          {missing}
        </p>
      )}
      {ready && blockedReason && (
        <p id={hintId} className="pl-6 text-xs text-muted-foreground">
          {blockedReason}
        </p>
      )}
      {status === 'not_connected' && (
        <p id={hintId} className="pl-6 text-xs text-muted-foreground">
          {t('channelNotConnected', { channel: label })}{' '}
          <Link href="/settings/integrations" className="font-medium text-primary hover:underline">
            {t('openIntegrations')}
          </Link>
        </p>
      )}
      {status === 'turned_off' && (
        <p id={hintId} className="pl-6 text-xs text-muted-foreground">
          {t('channelTurnedOff', { channel: label })}
        </p>
      )}
      {status === 'not_in_plan' && (
        <p id={hintId} className="pl-6 text-xs text-muted-foreground">
          {t('channelNotInPlan', { channel: label })}{' '}
          <Link
            href={isCloud ? '/settings/subscription' : '/settings/license'}
            className="font-medium text-primary hover:underline"
          >
            {isCloud ? tl('upgradePlan') : tl('activateLicense')}
          </Link>
        </p>
      )}
      {children}
    </div>
  )
}
