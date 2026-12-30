/**
 * A scheduled message that was not sent is counted in red on the Messages
 * page, and the bell's link opens the ones that failed.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

const address = vi.hoisted(() => ({ search: '' }))
const replace = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, refresh: vi.fn() }),
  usePathname: () => '/messages',
  useSearchParams: () => new URLSearchParams(address.search),
}))
vi.mock('@/features/scheduled-messages/Actions/scheduledMessageActions', () => ({
  getScheduledMessages: vi.fn(),
  sendScheduledMessageNow: vi.fn(),
  cancelScheduledMessage: vi.fn(),
  deleteScheduledMessage: vi.fn(),
}))
vi.mock('@/features/scheduled-messages/Components/ScheduleMessageDialog', () => ({
  CHANNEL_ICONS: {},
  ScheduleMessageDialog: () => null,
}))
vi.mock('@/features/inspection-reminders/Components/CampaignList', () => ({
  CampaignList: () => null,
}))
vi.mock('@/features/messaging/Components/UnifiedInbox', () => ({ UnifiedInbox: () => null }))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@/lib/use-format-date', () => ({
  useFormatDate: () => ({ formatDate: () => 'May 4', formatTime: () => '09:00' }),
}))

import { MessagesPageClient } from '@/features/messaging/Components/MessagesPageClient'
import type { ScheduledMessageListItem } from '@/features/scheduled-messages/Actions/scheduledMessageActions'

const message = (id: string, status: string, subject: string): ScheduledMessageListItem => ({
  id,
  channel: 'email',
  subject,
  body: 'Hi',
  recipient: 'kari@example.com',
  status,
  sendAt: new Date('2026-05-04T07:00:00Z'),
  frequency: 'once',
  endDate: null,
  sentAt: null,
  runCount: 0,
  lastRunAt: null,
  errorMessage: null,
  customer: null,
  vehicle: null,
})
const waiting = message('m1', 'scheduled', 'Winter tires')
const failed = message('m2', 'failed', 'Your car is ready')

const page = (scheduled: ScheduledMessageListItem[]) => (
  <MessagesPageClient
    threads={[]}
    channels={['sms']}
    emailState="off"
    initialScheduled={scheduled}
  />
)

beforeEach(() => {
  replace.mockClear()
})

it('counts the failed ones beside the upcoming ones on the tab', () => {
  address.search = ''
  const { rerender } = render(page([waiting, failed]))
  const count = () => screen.queryByTitle('Failed')
  expect(count()).toHaveTextContent('1')
  rerender(page([waiting]))
  expect(count()).toBeNull()
})

it('opens on the failed ones from the bell, with what has failed since', () => {
  address.search = 'tab=scheduled&show=failed'
  const { rerender } = render(page([waiting]))
  expect(screen.queryByText('Winter tires')).toBeNull()

  rerender(page([waiting, failed]))
  expect(screen.getByText('Your car is ready')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: /^Inbox/ }))
  expect(replace).toHaveBeenCalledWith('/messages', { scroll: false })
})
