/**
 * A customer answers while their conversation is open on the screen.
 *
 * The bell keeps the fifty newest notifications, and the open conversation
 * noticed a new message by that list growing. A workshop with fifty in the
 * bell (a few weeks of use) stopped seeing replies: nothing appeared in the
 * conversation, and no toast said so either, because the conversation was open.
 */
import type { ReactElement } from 'react'
import { act, render as renderBare, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'

const read = vi.hoisted(() => ({ sms: vi.fn(), telegram: vi.fn(), whatsapp: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/sms/Actions/smsActions', () => ({
  getConversation: read.sms,
  sendSmsToCustomer: vi.fn(),
  deleteSmsMessage: vi.fn(),
}))
vi.mock('@/features/sms/Components/SmsTemplateMenu', () => ({ SmsTemplateMenu: () => null }))
vi.mock('@/features/telegram/Actions/telegramActions', () => ({
  getTelegramConversation: read.telegram,
  sendTelegramToCustomer: vi.fn(),
  deleteTelegramMessage: vi.fn(),
}))
vi.mock('@/features/whatsapp/Actions/whatsappActions', () => ({
  getWhatsappConversation: read.whatsapp,
  getWhatsappConversationByPhone: read.whatsapp,
  getWhatsappWindowState: async () => ({
    success: true,
    data: { open: true, hasTemplate: true, hasMediaTemplate: true },
  }),
  sendWhatsappToCustomer: vi.fn(),
  deleteWhatsappMessage: vi.fn(),
}))

import {
  type Notification,
  useNotificationStore,
} from '@/features/notifications/store/notificationStore'
import { SmsConversation } from '@/features/sms/Components/SmsConversation'
import { TelegramConversation } from '@/features/telegram/Components/TelegramConversation'
import { WhatsappConversation } from '@/features/whatsapp/Components/WhatsappConversation'

const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

const REPLY = 'Can you tow it in today?'
const message = {
  id: 'm1',
  direction: 'inbound',
  body: REPLY,
  status: 'received',
  createdAt: '2026-11-10T09:00:00.000Z',
  fromNumber: '+4790000000',
  toNumber: '+4790000001',
  chatId: '1',
  media: [],
}

function notification(id: string, over: Partial<Notification> = {}): Notification {
  return {
    id,
    type: 'inspection_completed',
    title: 'Inspection done',
    message: '',
    entityType: 'Inspection',
    entityId: id,
    entityUrl: '/inspections',
    read: true,
    organizationId: 'org_1',
    createdAt: '2026-11-01T09:00:00.000Z',
    ...over,
  }
}

const arrives = (type: string, entityUrl: string) =>
  act(async () => {
    useNotificationStore
      .getState()
      .addNotification(notification('new', { type, entityUrl, read: false }))
  })

describe('a reply to an open conversation, with the bell full', () => {
  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn() as never
    useNotificationStore.setState({
      notifications: Array.from({ length: 50 }, (_, i) => notification(`old-${i}`)),
      unreadCount: 0,
    })
    read.sms.mockResolvedValue({ success: true, data: { messages: [message], nextCursor: null } })
    read.telegram.mockResolvedValue({
      success: true,
      data: { messages: [message], nextCursor: null },
    })
  })

  it('shows a text message', async () => {
    render(
      <SmsConversation
        customerId="c1"
        customerName="Ada Berg"
        customerPhone="+4790000000"
        initialMessages={[]}
        initialNextCursor={null}
      />
    )
    expect(screen.queryByText(REPLY)).not.toBeInTheDocument()
    await arrives('sms_inbound', '/messages?customerId=c1')
    expect(await screen.findByText(REPLY)).toBeInTheDocument()
  })

  it('shows a Telegram message', async () => {
    render(
      <TelegramConversation
        customerId="c1"
        customerName="Ada Berg"
        telegramChatId="1"
        initialMessages={[]}
        initialNextCursor={null}
      />
    )
    await arrives('telegram_inbound', '/messages?tab=telegram&customerId=c1')
    expect(await screen.findByText(REPLY)).toBeInTheDocument()
  })

  it('shows a WhatsApp message', async () => {
    read.whatsapp.mockResolvedValue({ success: true, data: [] })
    render(
      <WhatsappConversation
        thread={{ key: 'c1', customerId: 'c1', name: 'Ada Berg', phone: '+4790000000' }}
      />
    )
    await screen.findByText('Nothing here yet.')
    read.whatsapp.mockResolvedValue({ success: true, data: [message] })
    await arrives('whatsapp_inbound', '/messages?tab=whatsapp&customerId=c1')
    expect(await screen.findByText(REPLY)).toBeInTheDocument()
  })
  it('shows a WhatsApp message from a number that is no customer yet', async () => {
    read.whatsapp.mockResolvedValue({ success: true, data: [] })
    render(
      <WhatsappConversation
        thread={{ key: 'w', customerId: null, name: '+4790000000', phone: '+4790000000' }}
      />
    )
    await screen.findByText('Nothing here yet.')
    read.whatsapp.mockResolvedValue({ success: true, data: [message] })
    await arrives('whatsapp_inbound', '/messages?tab=whatsapp&contact=%2B4790000000')
    expect(await screen.findByText(REPLY)).toBeInTheDocument()
  })
})
