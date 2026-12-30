/**
 * When a message was written: only a time for one from today, the day too for
 * an older one, on the workshop's clock in every channel. "Can I come by
 * tomorrow?" with a bare 17:37 under it could be from today or last month.
 */
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'

vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '24h',
    // Half a day from the machine running the test.
    timezone: 'Pacific/Auckland',
    weekStartDay: 1,
  }),
}))
vi.mock('@/features/sms/Actions/smsActions', () => ({
  sendSmsToCustomer: vi.fn(),
  getConversation: vi.fn(),
  deleteSmsMessage: vi.fn(),
}))
vi.mock('@/features/sms/Components/SmsTemplateMenu', () => ({ SmsTemplateMenu: () => null }))

import { SmsConversation } from '@/features/sms/Components/SmsConversation'
import { TelegramMessageBubble } from '@/features/telegram/Components/TelegramMessageBubble'
import { WhatsappMessageBubble } from '@/features/whatsapp/Components/WhatsappMessageBubble'

beforeEach(() => {
  // 09:00 on 17 November in Auckland, still the 16th in UTC.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-16T20:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

/** 08:30 this morning in the workshop. */
const TODAY = '2026-11-16T19:30:00Z'
/** 23:30 the evening before there, though the same day in UTC. */
const YESTERDAY = '2026-11-16T10:30:00Z'

const base = { direction: 'inbound', body: 'Can I come by tomorrow?', status: 'received' }

function bubbles(createdAt: string) {
  return [
    <SmsConversation
      key="sms"
      customerId="c1"
      customerName="Kari"
      customerPhone="+4790000000"
      initialMessages={[{ ...base, id: 'm', createdAt, fromNumber: '', toNumber: '' }]}
      initialNextCursor={null}
    />,
    <WhatsappMessageBubble
      key="whatsapp"
      mounted
      message={{
        ...base,
        id: 'm',
        createdAt,
        mediaType: null,
        mediaFilename: null,
        mediaUrl: null,
        templateName: null,
        errorMessage: null,
      }}
    />,
    <TelegramMessageBubble
      key="telegram"
      mounted
      deleteLabel="Delete"
      onDelete={vi.fn()}
      msg={{ ...base, id: 'm', createdAt, chatId: '1' } as never}
    />,
  ]
}

it.each([0, 1, 2])('says the day of an older message (channel %i)', (channel) => {
  const { unmount } = render(bubbles(TODAY)[channel], { wrapper: ConfirmProvider })
  expect(screen.getByText('08:30')).toBeInTheDocument()
  unmount()

  render(bubbles(YESTERDAY)[channel], { wrapper: ConfirmProvider })
  expect(screen.getByText(/^2026-11-16.* 23:30$/)).toBeInTheDocument()
})

it('says why a text was not sent', () => {
  render(
    <SmsConversation
      customerId="c1"
      customerName="Kari"
      customerPhone="+4790000000"
      initialMessages={[
        {
          id: 'm',
          direction: 'outbound',
          body: 'Your car is ready',
          status: 'failed',
          errorMessage: 'The number is not a mobile phone',
          createdAt: TODAY,
          fromNumber: '',
          toNumber: '',
        },
      ]}
      initialNextCursor={null}
    />,
    { wrapper: ConfirmProvider }
  )
  expect(screen.getByText('The number is not a mobile phone')).toBeInTheDocument()
})
