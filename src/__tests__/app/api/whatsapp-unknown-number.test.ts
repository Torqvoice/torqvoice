// @vitest-environment node
/**
 * A WhatsApp message from somebody who is not a customer yet. Its
 * notification led to the Messages page without saying which conversation, so
 * pressing it opened "Pick a conversation" and the message had to be found.
 */
import { expect, it, vi } from 'vitest'

const notify = vi.hoisted(() => vi.fn())
const stored = vi.hoisted(() => ({
  message: { id: 'w1', body: 'Do you fix brakes?', fromNumber: '+4790000000' },
  customer: null as { id: string; name: string } | null,
}))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('@/lib/backup/freeze', () => ({ isRestoring: () => false }))
vi.mock('@/lib/backup/freeze-response', () => ({ restoringResponse: vi.fn() }))
vi.mock('@/lib/whatsapp', () => ({
  getWhatsappWebhookContext: async () => ({
    context: {},
    adapter: {
      id: 'meta',
      receive: async () => ({ inbound: [{ from: '+4790000000' }], statuses: [] }),
      acknowledge: () => new Response(null, { status: 200 }),
    },
  }),
  markWhatsappWebhookSeen: vi.fn(),
  recordInboundWhatsapp: async () => stored,
}))

import { POST } from '@/app/api/webhooks/whatsapp/[provider]/[organizationId]/route'

const link = async () => {
  notify.mockClear()
  await POST(new Request('http://app.test/hook', { method: 'POST' }), {
    params: Promise.resolve({ provider: 'meta', organizationId: 'org_1' }),
  })
  return notify.mock.calls[0][0].entityUrl
}

it('leads to the conversation with the number', async () => {
  expect(await link()).toBe('/messages?tab=whatsapp&contact=%2B4790000000')
})

it('leads to the customer when there is one', async () => {
  stored.customer = { id: 'c1', name: 'Ada' }
  expect(await link()).toBe('/messages?tab=whatsapp&customerId=c1')
})
