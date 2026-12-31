'use client'

import { handleGated } from '@/components/upgrade-gate'
import { useState, useEffect } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Loader2, Mail, MessageSquare, Send } from 'lucide-react'
import { toast } from 'sonner'
import { sendSmsToCustomer } from '@/features/sms/Actions/smsActions'
import { sendNotificationEmail } from '@/features/email/Actions/emailActions'
import { useShareChannels } from '@/features/messaging/Lib/useShareChannels'
import { useTranslations } from 'next-intl'

interface NotifyCustomerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  customer: {
    id: string
    name: string
    email: string | null
    phone: string | null
  }
  /**
   * The car the message is about, when there is one. The email template can
   * name it; a counter sale has none and the template leaves the gap.
   */
  vehicle?: {
    year?: number | null
    make?: string | null
    model?: string | null
    licensePlate?: string | null
    mileage?: number | null
  } | null
  defaultMessage: string
  emailSubject: string
  smsEnabled: boolean
  emailEnabled: boolean
  relatedEntityType?: string
  relatedEntityId?: string
}

export function NotifyCustomerDialog({
  open,
  onOpenChange,
  customer,
  vehicle,
  defaultMessage,
  emailSubject,
  smsEnabled,
  emailEnabled,
  relatedEntityType,
  relatedEntityId,
}: NotifyCustomerDialogProps) {
  const [message, setMessage] = useState(defaultMessage)
  const [sendSms, setSendSms] = useState(false)
  const [sendEmail, setSendEmail] = useState(false)
  const [sending, setSending] = useState(false)
  const t = useTranslations('workOrders.notify')

  const hasPhone = !!customer.phone
  const hasEmail = !!customer.email

  // smsEnabled and emailEnabled are what the plan includes; this is what the
  // workshop has set up. Undefined until the answer is in.
  const channels = useShareChannels(open)
  const smsUsable = smsEnabled && (!channels || channels.sms === 'ready')
  const emailUsable = emailEnabled && (!channels || channels.email === 'ready')
  const canSms = smsUsable && hasPhone
  const canEmail = emailUsable && hasEmail

  // Opened from outside, so the message starts afresh here and not in
  // onOpenChange. It is empty for a status without a text of its own.
  useEffect(() => {
    if (open) setMessage(defaultMessage)
  }, [open, defaultMessage])

  // A way to send it is ticked already, so Send is not grey without a reason.
  const channelsKnown = Boolean(channels)
  useEffect(() => {
    if (!open) return
    setSendSms(channelsKnown && canSms)
    setSendEmail(channelsKnown && !canSms && canEmail)
  }, [open, channelsKnown, canSms, canEmail])

  const handleSend = async () => {
    if (!sendSms && !sendEmail) return
    setSending(true)

    const results: string[] = []
    // Closed only when everything ticked was sent: what was typed is still
    // there to send again, or behind the upgrade prompt when the plan refused.
    let smsLeft = sendSms
    let emailLeft = sendEmail

    // A request that never reaches the server throws instead of answering.
    if (sendSms && hasPhone) {
      const res = await sendSmsToCustomer({
        customerId: customer.id,
        body: message,
        relatedEntityType,
        relatedEntityId,
      }).catch(() => null)
      if (res?.success) {
        results.push(t('smsSent'))
        smsLeft = false
      } else if (!res || !handleGated(res)) toast.error(res?.error || t('failedSms'))
    }

    if (sendEmail && hasEmail) {
      const res = await sendNotificationEmail({
        recipientEmail: customer.email!,
        subject: emailSubject,
        body: message,
        customerName: customer.name,
        vehicle: vehicle
          ? {
              year: vehicle.year,
              make: vehicle.make,
              model: vehicle.model,
              licensePlate: vehicle.licensePlate,
              mileage: vehicle.mileage,
            }
          : null,
      }).catch(() => null)
      if (res?.success) {
        results.push(t('emailSent'))
        emailLeft = false
      } else if (!res || !handleGated(res)) toast.error(res?.error || t('failedEmail'))
    }

    if (results.length > 0) {
      toast.success(results.join(' & '))
    }

    setSending(false)
    if (!smsLeft && !emailLeft) {
      onOpenChange(false)
      return
    }
    // What went out is unticked, so sending again does not send it twice.
    setSendSms(smsLeft)
    setSendEmail(emailLeft)
  }

  const canSend = (sendSms || sendEmail) && message.trim()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title', { name: customer.name })}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <Textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            className="resize-none"
          />

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id="notify-sms"
                checked={sendSms}
                onCheckedChange={(v) => setSendSms(v === true)}
                disabled={!canSms}
              />
              <Label
                htmlFor="notify-sms"
                className={`flex items-center gap-1.5 text-sm ${!canSms ? 'text-muted-foreground/50' : ''}`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                {t('sms')}
                {!hasPhone && <span className="text-xs">{t('noPhone')}</span>}
                {hasPhone && !smsUsable && <span className="text-xs">{t('notAvailable')}</span>}
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="notify-email"
                checked={sendEmail}
                onCheckedChange={(v) => setSendEmail(v === true)}
                disabled={!canEmail}
              />
              <Label
                htmlFor="notify-email"
                className={`flex items-center gap-1.5 text-sm ${!canEmail ? 'text-muted-foreground/50' : ''}`}
              >
                <Mail className="h-3.5 w-3.5" />
                {t('email')}
                {!hasEmail && <span className="text-xs">{t('noEmail')}</span>}
                {hasEmail && !emailUsable && <span className="text-xs">{t('notAvailable')}</span>}
              </Label>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {t('skip')}
            </Button>
            <Button onClick={handleSend} disabled={!canSend || sending}>
              {sending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-2 h-4 w-4" />
              )}
              {t('send')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
