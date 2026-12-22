// @vitest-environment node
/**
 * What a workshop types reaches the customer as typed.
 *
 * Sent as HTML, a message with a bare "<" or "&" in it was markup Telegram
 * could not read, so it refused the whole message.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/features/integrations/Lib/messaging', () => ({
  channelSettings: async () => new Map([['telegram.botToken', 'token']]),
}))

import { sendTelegramMessage } from '@/lib/telegram'

const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  // As the Bot API does: a tag it does not know is refused in HTML mode.
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
    const sent = JSON.parse(String(init.body))
    if (sent.parse_mode === 'HTML' && /<(?!\/?[bi]>)/.test(sent.text)) {
      return Response.json(
        { ok: false, description: "Bad Request: can't parse entities: Unsupported start tag" },
        { status: 400 }
      )
    }
    return Response.json({ ok: true, result: { message_id: 11 } })
  })
})
afterEach(() => vi.unstubAllGlobals())

it('sends a message with a less-than sign in it', async () => {
  const text = 'Pads are <3 mm & need replacing'
  await expect(sendTelegramMessage('org_1', { chatId: '42', text })).resolves.toEqual({
    messageId: 11,
  })
  expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).text).toBe(text)
})
