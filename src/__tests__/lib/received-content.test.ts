// @vitest-environment node
/**
 * A customer sends a photo of the damage, where the car is standing, or a
 * voice message. The customer sees it delivered. The workshop used to see
 * nothing at all (Telegram, photos sent as a text) or an empty bubble
 * (WhatsApp), so nobody knew an answer was expected.
 */
import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, notify } = vi.hoisted(() => ({
  db: {
    appSetting: { findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn() },
    customer: { findFirst: vi.fn() },
    smsMessage: { create: vi.fn(), updateMany: vi.fn() },
    telegramMessage: { create: vi.fn() },
    whatsappMessage: { create: vi.fn() },
    $queryRaw: vi.fn(),
  },
  notify: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/notify', () => ({ notify }))
vi.unmock('next-intl')
vi.mock('@/lib/backup/freeze', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backup/freeze')>()),
  isRestoring: () => false,
}))
vi.mock('@/lib/telegram', () => ({
  getOrgTelegramWebhookSecret: async () => 'hook-secret',
  sendTelegramMessage: vi.fn(),
}))
vi.mock('@/features/integrations/Lib/messaging', () => ({
  organizationForWebhookSecret: async () => 'org_1',
  channelSetup: async () => null,
  channelSettings: async () => new Map(),
}))

import { POST as telnyx } from '@/app/api/webhooks/sms/telnyx/route'
import { POST as twilio } from '@/app/api/webhooks/sms/twilio/route'
import { POST as telegram } from '@/app/api/webhooks/telegram/[organizationId]/route'
import { recordInboundWhatsapp } from '@/lib/whatsapp'
import { metaAdapter } from '@/lib/whatsapp/adapters/meta'
import { twilioAdapter } from '@/lib/whatsapp/adapters/twilio'

const ORG = 'org_1'
const workshopSpeaks = (value: string) =>
  db.appSetting.findMany.mockResolvedValue([{ key: 'workshop.locale', value }])

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  workshopSpeaks('en')
  db.customer.findFirst.mockResolvedValue({ id: 'cust_1', name: 'Dana' })
  db.$queryRaw.mockResolvedValue([])
  for (const table of [db.smsMessage, db.telegramMessage, db.whatsappMessage]) {
    table.create.mockImplementation(async ({ data }) => ({ id: 'msg_1', ...data }))
  }
})

const PHOTO = '(The customer sent a photo that cannot be shown here)'

describe('a photo sent as a text message', () => {
  const telnyxMessage = (payload: object) =>
    telnyx(
      new Request('http://app.test/hook?org_secret=s', {
        method: 'POST',
        body: JSON.stringify({
          data: {
            event_type: 'message.received',
            payload: { id: 'm1', from: { phone_number: '+15551234567' }, ...payload },
          },
        }),
      })
    )
  const twilioMessage = (form: Record<string, string>) =>
    twilio(
      new Request('http://app.test/hook?org_secret=s', {
        method: 'POST',
        body: new URLSearchParams({ From: '+15551234567', To: '+15550000000', ...form }),
      })
    )
  const stored = () => db.smsMessage.create.mock.calls[0]?.[0].data.body

  it('is told of when it comes without words (Telnyx)', async () => {
    await telnyxMessage({ text: '', media: [{ content_type: 'image/jpeg' }] })
    expect(stored()).toBe(PHOTO)
    expect(notify.mock.calls[0][0].message).toBe(`Dana: ${PHOTO}`)
  })

  it('is told of when it comes without words (Twilio)', async () => {
    await twilioMessage({ Body: '', NumMedia: '1', MediaContentType0: 'image/jpeg' })
    expect(stored()).toBe(PHOTO)
  })

  it('is told of under the words it came with, once however many there are', async () => {
    await twilioMessage({
      Body: 'It leaks here',
      NumMedia: '2',
      MediaContentType0: 'image/jpeg',
      MediaContentType1: 'image/jpeg',
    })
    expect(stored()).toBe(`It leaks here\n${PHOTO}`)
  })

  it('leaves an ordinary text as it was written', async () => {
    await twilioMessage({ Body: 'Is it ready?', NumMedia: '0' })
    expect(stored()).toBe('Is it ready?')
  })
})

describe('Telegram', () => {
  const send = (message: object) =>
    telegram(
      new Request(`http://app.test/${ORG}`, {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': 'hook-secret' },
        body: JSON.stringify({ message: { message_id: 7, chat: { id: 42 }, ...message } }),
      }),
      { params: Promise.resolve({ organizationId: ORG }) }
    )
  const stored = () => db.telegramMessage.create.mock.calls[0]?.[0].data.body

  it('keeps what was written under a photo', async () => {
    await send({ photo: [{}], caption: 'This side' })
    expect(stored()).toBe(`This side\n${PHOTO}`)
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('tells of a voice message in the workshop’s language', async () => {
    workshopSpeaks('nb')
    await send({ voice: {} })
    expect(stored()).toBe('(Kunden sendte en talemelding som ikke kan spilles av her)')
  })

  it('gives a place as a link to the map', async () => {
    await send({ location: { latitude: 41.88, longitude: -87.63 } })
    expect(stored()).toBe('Location: https://maps.google.com/?q=41.88,-87.63')
  })

  it('says nothing of a pinned message, which nobody sent', async () => {
    await send({ pinned_message: {} })
    expect(db.telegramMessage.create).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })
})

describe('WhatsApp', () => {
  const ctx = { organizationId: ORG, from: '+15550000000', credentials: { appSecret: 'app' } }

  /** What the bubble says for one message as Meta delivers it. */
  async function fromMeta(message: object) {
    const raw = JSON.stringify({
      entry: [
        { changes: [{ value: { messages: [{ id: 'w1', from: '15551234567', ...message }] } }] },
      ],
    })
    const signature = createHmac('sha256', 'app').update(raw).digest('hex')
    const events = await metaAdapter.receive(
      new Request('http://app.test/hook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': `sha256=${signature}` },
        body: raw,
      }),
      ctx
    )
    if (!events.inbound[0]) return null
    return (await recordInboundWhatsapp(ORG, 'meta', events.inbound[0])).message.body
  }

  it('shows a place, a contact, a pressed button and a reaction', async () => {
    expect(
      await fromMeta({ type: 'location', location: { latitude: 1.5, longitude: 2, name: 'Home' } })
    ).toBe('Location: Home https://maps.google.com/?q=1.5,2')
    expect(
      await fromMeta({
        type: 'contacts',
        contacts: [{ name: { formatted_name: 'Ole' }, phones: [{ phone: '+4790000000' }] }],
      })
    ).toBe('Contact: Ole +4790000000')
    expect(await fromMeta({ type: 'button', button: { text: 'Yes, book it' } })).toBe(
      'Yes, book it'
    )
    expect(await fromMeta({ type: 'reaction', reaction: { emoji: '👍' } })).toBe('👍')
  })

  it('never stores an empty bubble for a kind it does not know', async () => {
    expect(await fromMeta({ type: 'unsupported' })).toBe(
      '(The customer sent something that cannot be shown here)'
    )
  })

  it('files nothing when a reaction is taken back', async () => {
    expect(await fromMeta({ type: 'reaction', reaction: { emoji: '' } })).toBeNull()
  })

  it('leaves a photo to the bubble, which shows it', async () => {
    expect(await fromMeta({ type: 'image', image: { id: 'media1' } })).toBeUndefined()
  })

  it('shows a place sent through Twilio', async () => {
    const events = await twilioAdapter.receive(
      new Request('http://app.test/hook', {
        method: 'POST',
        body: new URLSearchParams({
          From: 'whatsapp:+15551234567',
          NumMedia: '0',
          Latitude: '1.5',
          Longitude: '2',
        }),
      }),
      { organizationId: ORG, from: '+15550000000', credentials: {} }
    )
    const { message } = await recordInboundWhatsapp(ORG, 'twilio', events.inbound[0])
    expect(message.body).toBe('Location: https://maps.google.com/?q=1.5,2')
  })
})
