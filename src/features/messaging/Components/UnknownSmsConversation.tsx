'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronUp, Loader2, MessageSquare, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useFormatDate } from '@/lib/use-format-date'
import { CustomerForm } from '@/features/customers/Components/CustomerForm'
import { getSmsConversationByNumber } from '@/features/sms/Actions/getSmsConversationByNumber'
import { MessageText } from './MessageText'

type Message = NonNullable<
  Awaited<ReturnType<typeof getSmsConversationByNumber>>['data']
>['messages'][number]

/**
 * Texts from a number that belongs to no customer yet.
 *
 * They are shown so the workshop can see who wrote and what they want, and
 * the number is one click from becoming a customer, which is what it takes to
 * reply. The texts move to that customer once they are added.
 */
export function UnknownSmsConversation({
  phone,
  refreshKey,
  onCustomerAdded,
  className,
}: {
  phone: string
  /** Changes when a new text arrives in this thread, to load it. */
  refreshKey?: string
  onCustomerAdded: (customer: { id: string; name: string }) => void
  className?: string
}) {
  const t = useTranslations('messaging.inbox')
  const tc = useTranslations('messages.conversation')
  const { formatDateTime } = useFormatDate()
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const scrollToEnd = useRef(true)
  const [failed, setFailed] = useState(false)
  const [adding, setAdding] = useState(false)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let cancelled = false
    setFailed(false)
    getSmsConversationByNumber(phone)
      .then((result) => {
        if (cancelled) return
        if (result.success && result.data) {
          scrollToEnd.current = true
          setMessages(result.data.messages)
          setNextCursor(result.data.nextCursor)
        } else setFailed(true)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [phone, refreshKey])

  useEffect(() => {
    if (messages?.length && scrollToEnd.current) {
      bottomRef.current?.scrollIntoView({ block: 'end' })
    }
  }, [messages])

  const loadOlder = async () => {
    if (!nextCursor) return
    setLoadingOlder(true)
    try {
      const result = await getSmsConversationByNumber(phone, nextCursor)
      if (result.success && result.data) {
        const older = result.data.messages
        scrollToEnd.current = false
        setMessages((current) => [...older, ...(current ?? [])])
        setNextCursor(result.data.nextCursor)
      }
    } catch {
      // The button stays, so it can be tried again.
    } finally {
      setLoadingOlder(false)
    }
  }

  return (
    <div className={cn('flex flex-col', className)}>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {nextCursor && (
          <div className="flex justify-center">
            <Button variant="ghost" size="sm" onClick={loadOlder} disabled={loadingOlder}>
              {loadingOlder ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <ChevronUp className="mr-1 h-3 w-3" />
              )}
              {tc('loadOlder')}
            </Button>
          </div>
        )}
        {messages === null && !failed ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : failed ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            {t('unknownLoadFailed')}
          </p>
        ) : messages && messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12">
            <MessageSquare className="mb-3 h-10 w-10 text-muted-foreground/40" />
          </div>
        ) : (
          messages?.map((msg) => {
            const isOutbound = msg.direction === 'outbound'
            return (
              <div
                key={msg.id}
                className={cn('flex', isOutbound ? 'justify-end' : 'justify-start')}
              >
                <div
                  className={cn(
                    'max-w-[75%] rounded-2xl px-4 py-2',
                    isOutbound ? 'bg-primary text-primary-foreground' : 'bg-muted'
                  )}
                >
                  <MessageText body={msg.body} />
                  <div
                    className={cn(
                      'mt-1 text-[10px]',
                      isOutbound ? 'text-right text-primary-foreground/70' : 'text-muted-foreground'
                    )}
                  >
                    {formatDateTime(msg.createdAt)}
                  </div>
                </div>
              </div>
            )
          })
        )}
        <div ref={bottomRef} />
      </div>

      <div className="flex shrink-0 flex-col gap-2 border-t bg-background p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">{t('unknownContact')}</p>
        <Button size="sm" className="shrink-0" onClick={() => setAdding(true)}>
          <UserPlus className="mr-1.5 h-4 w-4" />
          {t('addAsCustomer')}
        </Button>
      </div>

      <CustomerForm
        open={adding}
        onOpenChange={setAdding}
        defaults={{ phone }}
        onCreated={(customer) => onCustomerAdded({ id: customer.id, name: customer.name })}
      />
    </div>
  )
}
