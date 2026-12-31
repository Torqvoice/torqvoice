/**
 * When a message in a conversation was sent.
 *
 * SMS, Telegram and WhatsApp showed only the time, so a customer's "Can I come
 * today?" from last week looked as if it had just arrived, and the time was
 * the browser's rather than the workshop's.
 */
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/features/settings/Actions/timezoneActions', () => ({ adoptDetectedTimezone: vi.fn() }))
vi.mock('@/features/sms/Actions/smsActions', () => ({}))
vi.mock('@/features/sms/Components/SmsTemplateMenu', () => ({ SmsTemplateMenu: () => null }))

import { ConfirmProvider } from '@/components/confirm-dialog'
import { DateSettingsProvider } from '@/components/date-settings-context'
import { SmsConversation } from '@/features/sms/Components/SmsConversation'
import { TelegramMessageBubble } from '@/features/telegram/Components/TelegramMessageBubble'
import { WhatsappMessageBubble } from '@/features/whatsapp/Components/WhatsappMessageBubble'

const base = {
  direction: 'inbound',
  status: 'received',
  fromNumber: '+47',
  toNumber: '+47',
  chatId: '1',
  mediaType: null,
  mediaFilename: null,
  mediaUrl: null,
  templateName: null,
  errorMessage: null,
}
// 20:30 on the 9th in Honolulu, already the 10th nearly everywhere else.
const LAST_WEEK = {
  ...base,
  id: 'old',
  body: 'Can I come today?',
  createdAt: '2026-11-10T06:30:00Z',
}
const TODAY = { ...base, id: 'new', body: 'And now?', createdAt: '2026-11-17T19:15:00Z' }

const inWorkshop = (ui: ReactElement) =>
  render(
    <DateSettingsProvider dateFormat="yyyy-MM-dd" timeFormat="24h" timezone="Pacific/Honolulu">
      <ConfirmProvider>{ui}</ConfirmProvider>
    </DateSettingsProvider>
  )

describe('the time under a message', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-17T20:00:00Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    [
      'SMS',
      <SmsConversation
        key="sms"
        customerId="c1"
        customerName="Ada"
        customerPhone="+47"
        initialMessages={[LAST_WEEK, TODAY]}
        initialNextCursor={null}
      />,
    ],
    [
      'Telegram',
      <div key="telegram">
        {[LAST_WEEK, TODAY].map((msg) => (
          <TelegramMessageBubble key={msg.id} msg={msg} mounted deleteLabel="" onDelete={vi.fn()} />
        ))}
      </div>,
    ],
    [
      'WhatsApp',
      <div key="whatsapp">
        {[LAST_WEEK, TODAY].map((message) => (
          <WhatsappMessageBubble key={message.id} message={message} mounted />
        ))}
      </div>,
    ],
  ])('says which day an older %s message is from, on the workshop’s clock', async (_, ui) => {
    inWorkshop(ui)
    expect(await screen.findByText(/^2026-11-09.*20:30$/)).toBeInTheDocument()
    expect(screen.getByText('09:15')).toBeInTheDocument()
  })
})
