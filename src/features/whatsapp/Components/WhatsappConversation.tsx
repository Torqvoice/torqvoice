'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { setActiveConversation } from '@/features/messaging/activeConversation'
import { useNotificationStore } from '@/features/notifications/store/notificationStore'
import { useConfirm } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Clock, ImagePlus, Loader2, Send, Trash2, X } from 'lucide-react'
import { compressImage } from '@/lib/compress-image'
import {
  getWhatsappConversation,
  getWhatsappConversationByPhone,
  getWhatsappWindowState,
  sendWhatsappToCustomer,
  deleteWhatsappMessage,
} from '../Actions/whatsappActions'
import { WhatsappMessageBubble, type WhatsappMessageView } from './WhatsappMessageBubble'
import { cn } from '@/lib/utils'

export interface WhatsappThread {
  key: string
  customerId: string | null
  name: string
  phone: string
}

/**
 * One conversation, with the compose box the 24 hour rule allows.
 *
 * WhatsApp lets a business write freely only within 24 hours of the customer's
 * last message. That is stated above the box rather than discovered on send,
 * because a mechanic typing a paragraph deserves to know it will arrive as a
 * fixed template.
 */
export function WhatsappConversation({
  thread,
  onSent,
  className,
}: {
  thread: WhatsappThread
  /** Lets the surrounding list reload once a message is on its way. */
  onSent?: () => void
  /** How the surrounding pane wants this sized. */
  className?: string
}) {
  const t = useTranslations('whatsapp.messages')
  const tm = useTranslations('messages.conversation')
  const tc = useTranslations('common.buttons')
  const confirm = useConfirm()
  const router = useRouter()
  const [messages, setMessages] = useState<WhatsappMessageView[]>([])
  const [loading, setLoading] = useState(true)
  const [body, setBody] = useState('')
  const [attachment, setAttachment] = useState<{ url: string; name: string } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [windowState, setWindowState] = useState<{
    open: boolean
    hasTemplate: boolean
    hasMediaTemplate: boolean
  } | null>(null)
  const [isSending, startSending] = useTransition()
  const [mounted, setMounted] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const scrollAreaRef = useRef<HTMLDivElement>(null)
  /** Whether the reader is at the newest message, so growth may follow. */
  const atBottom = useRef(true)

  useEffect(() => setMounted(true), [])

  useEffect(() => {
    if (!thread.customerId) return
    setActiveConversation([`/messages?tab=whatsapp&customerId=${thread.customerId}`])
    return () => setActiveConversation(null)
  }, [thread.customerId])

  // A read that cannot reach the server throws instead of answering. It is
  // caught and treated the way a refusal is, so the spinner stops and a send
  // that reads the thread back afterwards does not throw out of its transition.
  const load = useCallback(async () => {
    // No customer yet, so the history is filed under the number itself. It is
    // still readable: only replying needs a customer to reply to.
    if (!thread.customerId) {
      const conversation = await getWhatsappConversationByPhone(thread.phone).catch(() => null)
      setMessages(
        conversation?.success && conversation.data
          ? (conversation.data as unknown as WhatsappMessageView[])
          : []
      )
      setLoading(false)
      return
    }
    const [conversation, state] = await Promise.all([
      getWhatsappConversation(thread.customerId).catch(() => null),
      getWhatsappWindowState(thread.customerId).catch(() => null),
    ])
    if (conversation?.success && conversation.data) {
      setMessages(conversation.data as unknown as WhatsappMessageView[])
    }
    if (state?.success && state.data) {
      setWindowState({
        open: state.data.open,
        hasTemplate: state.data.hasTemplate,
        hasMediaTemplate: state.data.hasMediaTemplate,
      })
    }
    setLoading(false)
  }, [thread.customerId, thread.phone])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  // A message from this customer arriving while the thread is open: the
  // feed is quiet about it (the registration above), so the thread itself
  // has to show it.
  useEffect(() => {
    if (!thread.customerId) return
    const link = `/messages?tab=whatsapp&customerId=${thread.customerId}`
    let lastCount = useNotificationStore.getState().notifications.length
    return useNotificationStore.subscribe((state) => {
      const { notifications } = state
      const grew = notifications.length > lastCount
      lastCount = notifications.length
      if (!grew) return
      const latest = notifications[0]
      if (latest?.type === 'whatsapp_inbound' && latest.entityUrl === link) void load()
    })
  }, [thread.customerId, load])

  // Opening a thread should land on the newest message. Scrolling once on
  // mount ran before the messages had loaded, so it scrolled an empty list and
  // stayed at the top.
  const initialScrollDone = useRef(false)
  useEffect(() => {
    const el = scrollAreaRef.current
    // While loading, the pane shows a spinner rather than the list, so there
    // is nothing to scroll yet and the first message count arrives before the
    // messages are on screen.
    if (!el || loading || messages.length === 0) return

    if (initialScrollDone.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      return
    }
    initialScrollDone.current = true
    // Two frames: one for the messages to render, one for layout to settle.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight
      })
    })
  }, [messages.length, loading])

  // A photo has no height until it loads, so a thread ending in one would
  // settle just short of the bottom. Follow the growth, but only while the
  // reader is already there: nobody wants to be yanked away mid-thread.
  useEffect(() => {
    const el = scrollAreaRef.current
    if (!el || typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight
    })
    for (const child of Array.from(el.children)) observer.observe(child)
    return () => observer.disconnect()
  }, [messages.length, loading])

  const onScroll = () => {
    const el = scrollAreaRef.current
    if (!el) return
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  const handleAttach = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setUploading(true)
    try {
      const compressed = await compressImage(file)
      const form = new FormData()
      form.append('file', compressed)
      const response = await fetch('/api/protected/upload', { method: 'POST', body: form })
      if (!response.ok) throw new Error(t('attachFailed'))
      const { url } = await response.json()
      setAttachment({ url, name: file.name })
    } catch {
      toast.error(t('attachFailed'))
    } finally {
      setUploading(false)
    }
  }

  const handleSend = () => {
    if (!thread.customerId) return
    if (!body.trim() && !attachment) return

    startSending(async () => {
      // An action that cannot reach the server throws instead of answering, so
      // it is caught and reported the way a refusal is.
      const result = await sendWhatsappToCustomer({
        customerId: thread.customerId as string,
        body: body.trim() || undefined,
        mediaUrl: attachment?.url,
        mediaType: attachment ? 'image' : undefined,
        mediaFilename: attachment?.name,
      }).catch(() => null)

      if (!result?.success) {
        toast.error(result?.error ?? t('sendFailed'))
        return
      }
      if (result.data?.usedTemplate) toast.info(t('sentAsTemplateNotice'))

      setBody('')
      setAttachment(null)
      await load()
      // The thread list is server-rendered, so a first message to someone new
      // only appears there once the page reloads its data.
      router.refresh()
      onSent?.()
      endRef.current?.scrollIntoView({ behavior: 'smooth' })
    })
  }

  const handleDelete = async (message: WhatsappMessageView) => {
    const ok = await confirm({
      title: tm('deleteTitle'),
      description: tm('deleteDescription'),
      confirmLabel: tc('delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    startSending(async () => {
      const result = await deleteWhatsappMessage(message.id).catch(() => null)
      if (result?.success) {
        setMessages((previous) => previous.filter((item) => item.id !== message.id))
      } else {
        toast.error(result?.error ?? t('deleteFailed'))
      }
    })
  }

  const blocked =
    windowState?.open === false &&
    (attachment ? !windowState.hasMediaTemplate : !windowState.hasTemplate)

  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)}>
      <div
        ref={scrollAreaRef}
        onScroll={onScroll}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4"
      >
        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          messages.map((message) => (
            <WhatsappMessageBubble
              key={message.id}
              message={message}
              mounted={mounted}
              onDelete={handleDelete}
            />
          ))
        )}
        <div ref={endRef} />
      </div>

      <div className="shrink-0 space-y-2 border-t bg-background p-4">
        {!thread.customerId ? (
          <p className="text-sm text-muted-foreground">{t('unknownNumber')}</p>
        ) : (
          <>
            {windowState?.open === false && (
              <p className="flex items-start gap-2 rounded-lg border bg-muted/50 p-3 text-xs text-muted-foreground">
                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {windowState.hasTemplate ? t('windowClosed') : t('windowBlocked')}
                  {!windowState.hasTemplate && (
                    <Link
                      href="/settings/integrations"
                      className="ml-1 font-medium text-primary hover:underline"
                    >
                      {t('windowBlockedAction')}
                    </Link>
                  )}
                </span>
              </p>
            )}

            {attachment && (
              <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                <span className="truncate">{attachment.name}</span>
                <button
                  type="button"
                  onClick={() => setAttachment(null)}
                  className="text-muted-foreground hover:text-destructive"
                  aria-label={t('removeAttachment')}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="flex items-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => fileRef.current?.click()}
                disabled={uploading || isSending || blocked}
                aria-label={t('attach')}
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ImagePlus className="h-4 w-4" />
                )}
              </Button>
              <Textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                placeholder={blocked ? t('windowBlockedPlaceholder') : t('placeholder')}
                disabled={blocked}
                rows={2}
                className="min-h-[44px] flex-1 resize-none"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    handleSend()
                  }
                }}
              />
              <Button
                type="button"
                onClick={handleSend}
                disabled={isSending || blocked || (!body.trim() && !attachment)}
                aria-label={t('send')}
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              onChange={handleAttach}
              className="hidden"
            />
          </>
        )}
      </div>
    </div>
  )
}
