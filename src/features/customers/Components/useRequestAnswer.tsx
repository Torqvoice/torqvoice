'use client'

import { Loader2, Send } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useFormatDate } from '@/lib/use-format-date'
import { getRequestAnswer, type RequestAnswer } from '../Actions/getRequestAnswer'
import { sendRequestAnswer } from '../Actions/sendRequestAnswer'
import { REQUEST_ANSWER_MAX_LENGTH } from '../Lib/requestAnswerLimit'

/**
 * After a customer's request was accepted or dismissed: the message that
 * tells them, ready to send. `answerRequest` opens it and runs `then` once
 * it is sent or left; a customer who cannot be reached is said so instead,
 * so that somebody calls them.
 */
export function useRequestAnswer(): {
  answerRequest: (requestId: string, then?: () => void) => Promise<void>
  answerDialog: ReactNode
} {
  const t = useTranslations('customers.serviceRequests.answer')
  const { formatDateTime } = useFormatDate()
  const [open, setOpen] = useState<{
    requestId: string
    answer: RequestAnswer
    then?: () => void
  } | null>(null)
  const [text, setText] = useState('')
  const [isSending, setIsSending] = useState(false)

  const answerRequest = async (requestId: string, then?: () => void) => {
    // Caught: the request is answered by now, whatever becomes of the message.
    const result = await getRequestAnswer(requestId).catch(() => null)
    const answer = result?.success ? result.data : null
    if (!answer) {
      toast.warning(t('loadFailed'))
      then?.()
      return
    }
    if (!answer.channel) {
      toast.warning(t('nobody', { name: answer.customerName }))
      then?.()
      return
    }
    setText(answer.text)
    setOpen({ requestId, answer, then })
  }

  const close = () => {
    const then = open?.then
    setOpen(null)
    then?.()
  }

  const send = async () => {
    if (!open || !text.trim()) return
    setIsSending(true)
    const result = await sendRequestAnswer({ requestId: open.requestId, text }).catch(() => null)
    setIsSending(false)
    if (!result?.success) {
      toast.error(result?.error ?? t('sendFailed'))
      return
    }
    toast.success(t('sent', { name: open.answer.customerName }))
    close()
  }

  const answer = open?.answer
  const answerDialog = (
    <Dialog open={!!open} onOpenChange={(next) => !next && !isSending && close()}>
      <DialogContent className="max-w-md">
        {answer && (
          <>
            <DialogHeader>
              <DialogTitle>{t('title', { name: answer.customerName })}</DialogTitle>
              <DialogDescription>
                {t(answer.channel === 'sms' ? 'bySms' : 'byEmail', { to: answer.to ?? '' })}
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-3">
              {answer.calendarTime && (
                <p className="rounded-md border bg-muted/50 px-3 py-2 text-sm">
                  {t('calendarTime', {
                    when: formatDateTime(answer.calendarTime),
                    name: answer.customerName,
                  })}
                </p>
              )}
              <div className="space-y-2">
                <Label htmlFor="request-answer">{t('message')}</Label>
                <Textarea
                  id="request-answer"
                  value={text}
                  maxLength={REQUEST_ANSWER_MAX_LENGTH}
                  onChange={(event) => setText(event.target.value)}
                  rows={5}
                />
              </div>
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={close} disabled={isSending}>
                {t('skip')}
              </Button>
              <Button onClick={send} disabled={isSending || !text.trim()}>
                {isSending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                {t('send')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )

  return { answerRequest, answerDialog }
}
