// @vitest-environment node
/**
 * The workshop answers in the portal's chat and the customer, who is not
 * looking at it, is told by email or text. One notice until they have read
 * it, and an answer is never lost because the notice failed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  waiting: 0,
  customer: { id: 'kari', name: 'Kari', email: 'kari@example.com', phone: '+4791234567' } as {
    id: string
    name: string
    email: string | null
    phone: string | null
  },
  mailSetUp: true,
  sms: true,
  smsProvider: 'twilio' as string | null,
}))

vi.mock('@/lib/db', () => ({
  db: {
    customer: { findFirst: async () => state.customer },
    organization: { findUnique: async () => ({ name: 'Fjord Auto', portalSlug: 'fjord' }) },
    portalMessage: {
      count: async () => state.waiting,
      findMany: async () => [],
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
        id: 'pm1',
        readAt: null,
        createdAt: new Date(),
        author: null,
      }),
    },
  },
}))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: object) => Promise<unknown>) => ({
    success: true,
    data: await fn({ organizationId: 'org1', userId: 'jonas' }),
  }),
}))
vi.mock('@/lib/demo', () => ({ demoGuard: vi.fn() }))
vi.mock('@/lib/files/manager', () => ({ releaseFiles: vi.fn() }))
vi.mock('@/features/portal/Lib/chat.server', () => ({
  PORTAL_MESSAGE_SELECT: {},
  isPortalChatOpen: async () => true,
  workshopPortalUpload: () => null,
}))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'en' }))
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await vi.importActual<typeof import('next-intl')>('next-intl')
  const messages = { portal: (await import('../../../../messages/en/portal.json')).default }
  return {
    getTranslations: async ({ namespace }: { namespace: string }) =>
      createTranslator({ locale: 'en', messages, namespace } as never),
  }
})
vi.mock('@/lib/email', () => ({ orgMailIsSetUp: async () => state.mailSetUp }))
vi.mock('@/lib/features', () => ({ getFeatures: async () => ({ sms: state.sms }) }))
vi.mock('@/lib/sms', () => ({
  getOrgSmsProvider: async () => state.smsProvider,
  normalizeOrgPhone: async (_: string, phone: string) => phone,
}))
const mail = vi.hoisted(() => vi.fn())
const text = vi.hoisted(() => vi.fn())
vi.mock('@/features/email/Lib/sendTemplatedMail', () => ({ sendTemplatedMail: mail }))
vi.mock('@/features/sms/Lib/deliverSms.server', () => ({ deliverSms: text }))

import {
  getPortalConversation,
  sendPortalReply,
} from '@/features/messaging/Actions/portalThreadActions'

const answer = () => sendPortalReply({ customerId: 'kari', body: 'Ready at three.' })

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example')
  mail.mockReset()
  text.mockReset()
  state.waiting = 0
  state.customer = { id: 'kari', name: 'Kari', email: 'kari@example.com', phone: '+4791234567' }
  state.mailSetUp = true
  state.sms = true
  state.smsProvider = 'twilio'
})

describe('telling a customer that they were answered', () => {
  it('emails them where to read it, without the answer itself', async () => {
    const result = await answer()
    expect(result.data?.told).toBe('email')
    expect(text).not.toHaveBeenCalled()
    const [org, sent] = mail.mock.calls[0]
    expect(org).toBe('org1')
    expect(sent.to).toBe('kari@example.com')
    expect(sent.subject).toBe('Fjord Auto has answered you')
    expect(sent.context.message).toContain('https://app.example/portal/fjord/messages')
    expect(sent.context.message).not.toContain('Ready at three.')
  })

  it.each([
    ['has no email address', () => (state.customer.email = null)],
    ['is with a workshop that has no email set up', () => (state.mailSetUp = false)],
  ])('texts a customer who %s', async (_, arrange) => {
    arrange()
    expect((await answer()).data?.told).toBe('sms')
    expect(mail).not.toHaveBeenCalled()
    expect(text.mock.calls[0][1]).toMatchObject({ to: '+4791234567', customerId: 'kari' })
  })

  it('sends nothing more while the last answer is unread', async () => {
    state.waiting = 1
    const result = await answer()
    expect(result.success).toBe(true)
    expect(result.data?.told).toBeNull()
    expect(mail).not.toHaveBeenCalled()
  })

  it('keeps the answer and says so when the notice fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mail.mockRejectedValue(new Error('refused'))
    const result = await answer()
    expect(result.success).toBe(true)
    expect(result.data?.message.body).toBe('Ready at three.')
    expect(result.data?.told).toBe('failed')
  })

  it('sends no text on a plan without SMS', async () => {
    state.customer.email = null
    state.sms = false
    expect((await answer()).data?.told).toBeNull()
    expect(text).not.toHaveBeenCalled()
  })

  it('says beforehand how the customer will hear', async () => {
    expect((await getPortalConversation('kari')).data?.tellBy).toBe('email')
    state.mailSetUp = false
    expect((await getPortalConversation('kari')).data?.tellBy).toBe('sms')
    state.smsProvider = null
    expect((await getPortalConversation('kari')).data?.tellBy).toBeNull()
  })
})
