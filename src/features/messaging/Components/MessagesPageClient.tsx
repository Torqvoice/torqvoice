'use client'

import {
  CampaignList,
  type CampaignListItem,
} from '@/features/inspection-reminders/Components/CampaignList'

import { useCallback, useEffect, useState, useTransition } from 'react'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { CalendarClock, Inbox, Megaphone } from 'lucide-react'
import { ScheduledMessageList } from '@/features/scheduled-messages/Components/ScheduledMessageList'
import { ScheduleMessageDialog } from '@/features/scheduled-messages/Components/ScheduleMessageDialog'
import {
  getScheduledMessages,
  type ScheduledMessageListItem,
} from '@/features/scheduled-messages/Actions/scheduledMessageActions'
import type { MessageChannel } from '@/features/scheduled-messages/Schema/scheduledMessageSchema'
import type { EmailChannelState, InboxThread, MessagingChannel } from '../Actions/inboxActions'
import { type InboxFocus, UnifiedInbox } from './UnifiedInbox'

/**
 * The Messages page: one inbox across every channel, and the scheduled queue.
 *
 * This used to be the SMS inbox with everything else bolted beside it. The
 * conversations themselves now live in UnifiedInbox, which leaves this as what
 * it always described itself as: the page's two halves and the frame they sit
 * in.
 */
type Tab = 'inbox' | 'scheduled' | 'campaigns'

const NO_MESSAGES: ScheduledMessageListItem[] = []

export function MessagesPageClient({
  threads,
  initialCursor = null,
  channels,
  emailState,
  initialScheduled = NO_MESSAGES,
  campaigns = [],
  availableChannels = [],
  focus = null,
}: {
  threads: InboxThread[]
  /** Where the inbox's next page starts. */
  initialCursor?: string | null
  /** Channels with a working provider, for the composer. */
  channels: MessagingChannel[]
  /** Whether email is a channel here, one the workshop answers elsewhere, or neither. */
  emailState: EmailChannelState
  initialScheduled?: ScheduledMessageListItem[]
  campaigns?: CampaignListItem[]
  availableChannels?: MessageChannel[]
  /** The conversation the address names, if any. */
  focus?: InboxFocus | null
}) {
  const t = useTranslations('messaging.inbox')
  const tp = useTranslations('messages.page')
  const ts = useTranslations('scheduledMessages.list')
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [, startRefresh] = useTransition()

  const [scheduled, setScheduled] = useState(initialScheduled)
  // Read again when a link brings the person here from the bell, while the
  // page was already open.
  useEffect(() => setScheduled(initialScheduled), [initialScheduled])
  const [showScheduleDialog, setShowScheduleDialog] = useState(false)

  const tabParam = searchParams.get('tab')
  const tab: Tab =
    tabParam === 'scheduled' ? 'scheduled' : tabParam === 'campaigns' ? 'campaigns' : 'inbox'

  /** The tab lives in the URL, so the queue and the inbox can be linked to. */
  const setTab = useCallback(
    (next: Tab) => {
      const params = new URLSearchParams(searchParams.toString())
      if (next === 'inbox') params.delete('tab')
      else params.set('tab', next)
      params.delete('show')
      const query = params.toString()
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    },
    [pathname, router, searchParams]
  )

  const refreshScheduled = useCallback(async () => {
    const result = await getScheduledMessages()
    if (result.success && result.data) setScheduled(result.data)
  }, [])

  const upcomingCount = scheduled.filter((message) => message.status === 'scheduled').length
  const failedCount = scheduled.filter((message) => message.status === 'failed').length
  // Where the bell sends somebody when a message was not sent.
  const showFailed = searchParams.get('show') === 'failed'

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg border p-1">
          <Button
            size="sm"
            variant={tab === 'inbox' ? 'default' : 'ghost'}
            className="h-8"
            onClick={() => setTab('inbox')}
          >
            <Inbox className="mr-1.5 h-3.5 w-3.5" />
            {tp('tabs.inbox')}
          </Button>
          <Button
            size="sm"
            variant={tab === 'scheduled' ? 'default' : 'ghost'}
            className="h-8"
            onClick={() => setTab('scheduled')}
          >
            <CalendarClock className="mr-1.5 h-3.5 w-3.5" />
            {tp('tabs.scheduled')}
            {upcomingCount > 0 && (
              <Badge variant="secondary" className="ml-1.5 h-5 min-w-5 px-1 text-xs">
                {upcomingCount}
              </Badge>
            )}
            {failedCount > 0 && (
              <Badge
                variant="destructive"
                className="ml-1.5 h-5 min-w-5 px-1 text-xs"
                title={ts('filters.failed')}
              >
                {failedCount}
                <span className="sr-only">{ts('filters.failed')}</span>
              </Badge>
            )}
          </Button>
          <Button
            size="sm"
            variant={tab === 'campaigns' ? 'default' : 'ghost'}
            className="h-8"
            onClick={() => setTab('campaigns')}
          >
            <Megaphone className="mr-1.5 h-3.5 w-3.5" />
            {tp('tabs.campaigns')}
          </Button>
        </div>

        <Button size="sm" variant="outline" onClick={() => setShowScheduleDialog(true)}>
          <CalendarClock className="mr-1 h-3.5 w-3.5" />
          {ts('scheduleMessage')}
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border bg-background">
        {tab === 'campaigns' ? (
          <CampaignList campaigns={campaigns} />
        ) : tab === 'scheduled' ? (
          <div className="min-w-0 flex-1">
            <ScheduledMessageList
              key={showFailed ? 'failed' : 'upcoming'}
              initialFilter={showFailed ? 'failed' : 'upcoming'}
              messages={scheduled}
              availableChannels={availableChannels}
              onChanged={refreshScheduled}
            />
          </div>
        ) : channels.length === 0 && threads.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
            <Inbox className="mb-3 h-10 w-10 text-muted-foreground/40" />
            <p className="text-sm font-medium">{t('noChannelsTitle')}</p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">{t('noChannelsHint')}</p>
            <Button size="sm" variant="outline" className="mt-4" asChild>
              <a href="/settings/integrations">{t('goToProviders')}</a>
            </Button>
          </div>
        ) : (
          <UnifiedInbox
            focus={focus}
            threads={threads}
            initialCursor={initialCursor}
            channels={channels}
            emailState={emailState}
            onChanged={() => startRefresh(() => router.refresh())}
          />
        )}
      </div>

      <ScheduleMessageDialog
        open={showScheduleDialog}
        onOpenChange={setShowScheduleDialog}
        availableChannels={availableChannels}
        onSaved={() => {
          refreshScheduled()
          setTab('scheduled')
        }}
      />
    </div>
  )
}
