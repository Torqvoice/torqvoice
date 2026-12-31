import { Suspense } from 'react'
import { getAuthContext } from '@/lib/get-auth-context'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getScheduledMessages } from '@/features/scheduled-messages/Actions/scheduledMessageActions'
import { getAvailableChannels } from '@/features/scheduled-messages/Lib/availableChannels'
import {
  getInboxThreads,
  type InboxPage,
  type MessagingChannel,
} from '@/features/messaging/Actions/inboxActions'
import { MessagesPageClient } from '@/features/messaging/Components/MessagesPageClient'
import type { InboxFocus } from '@/features/messaging/Components/UnifiedInbox'
import { PageHeader } from '@/components/page-header'
import { listInspectionReminderCampaigns } from '@/features/inspection-reminders/Actions/inspectionReminderActions'
import { pageTitle } from '@/lib/page-title'

export function generateMetadata() {
  return pageTitle('messages')
}

const CHANNELS: MessagingChannel[] = ['sms', 'whatsapp', 'telegram', 'email', 'portal']

type SearchParams = Record<string, string | string[] | undefined>

function param(sp: SearchParams, key: string): string | null {
  const value = sp[key]
  return typeof value === 'string' && value ? value : null
}

/**
 * The conversation a link names. Notifications carry `customerId`, with the
 * channel as `channel` or, in links already stored, as `tab=telegram` or
 * `tab=whatsapp`; a text or WhatsApp message from a number with no customer
 * carries `contact`. The customer is read here, inside the workshop, so a link to
 * someone else's customer opens nothing.
 */
async function resolveFocus(sp: SearchParams, organizationId: string): Promise<InboxFocus | null> {
  const named = param(sp, 'channel') ?? param(sp, 'tab')
  const channel = CHANNELS.find((c) => c === named) ?? 'sms'
  let customerId = param(sp, 'customerId')
  const contact = param(sp, 'contact')

  // A message from an unknown number whose sender has since been added as a
  // customer: its notification still names the number, but the messages now
  // live in the customer's thread.
  if (!customerId && contact && (channel === 'sms' || channel === 'whatsapp')) {
    const latest = {
      where: { organizationId, direction: 'inbound', fromNumber: contact },
      orderBy: { createdAt: 'desc' },
      select: { customerId: true },
    } as const
    const claimed =
      channel === 'sms'
        ? await db.smsMessage.findFirst(latest)
        : await db.whatsappMessage.findFirst(latest)
    if (claimed?.customerId) customerId = claimed.customerId
  }

  if (customerId) {
    const customer = await db.customer.findFirst({
      where: { id: customerId, organizationId },
      select: { id: true, name: true, phone: true, email: true },
    })
    if (!customer) return null
    // A portal thread is listed under the customer's email, or their number.
    const contact =
      channel === 'email'
        ? customer.email
        : channel === 'portal'
          ? customer.email || customer.phone
          : customer.phone
    return { channel, customerId: customer.id, name: customer.name, contact: contact ?? '' }
  }
  // A number or an email address that matched no customer: the thread is
  // filed under the contact itself.
  if (contact && (channel === 'sms' || channel === 'whatsapp' || channel === 'email')) {
    const named = channel === 'email' ? contact.toLowerCase() : contact
    return { channel, customerId: null, name: named, contact: named }
  }
  return null
}

export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const ctx = await getAuthContext()
  if (!ctx) redirect('/auth/sign-in')
  const sp = await searchParams

  // One inbox for every channel, so the page loads them together rather than
  // asking which one the workshop meant.
  const [inboxResult, scheduledResult, messageChannels, campaignsResult, focus] = await Promise.all(
    [
      getInboxThreads(),
      getScheduledMessages(),
      getAvailableChannels(ctx.organizationId),
      listInspectionReminderCampaigns(),
      resolveFocus(sp, ctx.organizationId),
    ]
  )

  const inbox: InboxPage =
    inboxResult.success && inboxResult.data
      ? inboxResult.data
      : { threads: [], nextCursor: null, channels: [], emailState: 'off' }
  const scheduled = scheduledResult.success && scheduledResult.data ? scheduledResult.data : []
  const campaigns = campaignsResult.success && campaignsResult.data ? campaignsResult.data : []

  return (
    // The inbox is a full-height pane with its own scrolling regions, so the
    // page is bounded by the viewport rather than growing the document.
    <div className="flex h-[calc(100svh-3.5rem)] flex-col overflow-hidden md:h-svh">
      <PageHeader />
      <div className="flex min-h-0 flex-1 flex-col p-4 pt-0">
        <Suspense>
          <MessagesPageClient
            threads={inbox.threads}
            initialCursor={inbox.nextCursor}
            channels={inbox.channels}
            emailState={inbox.emailState}
            initialScheduled={scheduled}
            campaigns={campaigns}
            availableChannels={messageChannels}
            focus={focus}
          />
        </Suspense>
      </div>
    </div>
  )
}
