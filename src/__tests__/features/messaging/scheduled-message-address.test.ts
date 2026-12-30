/**
 * A message is not scheduled to a customer it cannot reach. It used to be
 * taken, and failed on the day without anyone looking.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  customer: { findFirst: vi.fn() },
  scheduledMessage: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: object) => Promise<unknown>) => {
    try {
      return { success: true, data: await fn({ organizationId: 'org_1', userId: 'user_1' }) }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  },
}))
vi.mock('@/lib/owned-records', () => ({
  assertOwnedCustomer: vi.fn(),
  assertOwnedVehicle: vi.fn(),
}))
vi.mock('@/lib/features', () => ({ requireFeature: vi.fn() }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Europe/Oslo' }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/features/sms/Lib/smsRefusalText.server', () => ({ smsRefusalForPerson: vi.fn() }))
vi.mock('@/features/scheduled-messages/Lib/dispatchScheduledMessage', () => ({
  dispatchScheduledMessage: vi.fn(),
  nextSendAt: vi.fn(),
}))
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => {
    const { createTranslator } = await vi.importActual<typeof import('next-intl')>('next-intl')
    const scheduledMessages = (await import('../../../../messages/en/scheduledMessages.json'))
      .default
    return createTranslator({ locale: 'en', messages: { scheduledMessages }, namespace } as never)
  },
}))

import {
  createScheduledMessage,
  updateScheduledMessage,
} from '@/features/scheduled-messages/Actions/scheduledMessageActions'

const kari = { name: 'Kari Nordmann', email: null, phone: null, telegramChatId: null }
const message = (over: object = {}) => ({
  channel: 'email',
  subject: 'Your car is ready',
  body: 'Come and get it',
  customerId: 'cust_1',
  sendAt: '2099-01-01T09:00',
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  db.customer.findFirst.mockResolvedValue(kari)
  db.scheduledMessage.create.mockResolvedValue({ id: 'm1' })
  db.scheduledMessage.update.mockResolvedValue({ id: 'm1' })
  db.scheduledMessage.findFirst.mockResolvedValue({
    id: 'm1',
    channel: 'email',
    recipient: null,
    customerId: 'cust_1',
  })
})

describe('scheduling to a customer without an address', () => {
  it.each([
    ['email', /^Kari Nordmann has no email address\. Add one to the customer/],
    ['sms', /^Kari Nordmann has no phone number\. Add one to the customer/],
    ['whatsapp', /^Kari Nordmann has no phone number\./],
    ['telegram', /^Kari Nordmann is not connected on Telegram\./],
  ])('is refused by %s, and says what to do', async (channel, text) => {
    const result = await createScheduledMessage(message({ channel }))
    expect(result.success).toBe(false)
    expect(result.error).toMatch(text)
    expect(db.scheduledMessage.create).not.toHaveBeenCalled()
  })

  it('is taken with an address typed, on file, or for a note to the workshop', async () => {
    expect((await createScheduledMessage(message({ recipient: 'k@example.com' }))).success).toBe(
      true
    )
    expect((await createScheduledMessage(message({ channel: 'in_app' }))).success).toBe(true)
    db.customer.findFirst.mockResolvedValue({ ...kari, email: 'kari@example.com' })
    expect((await createScheduledMessage(message())).success).toBe(true)
  })
})

describe('changing a scheduled message', () => {
  it('is refused in the same way', async () => {
    const result = await updateScheduledMessage(message({ id: 'm1', recipient: '' }))
    expect(result.error).toMatch(/^Kari Nordmann has no email address/)
    expect(db.scheduledMessage.update).not.toHaveBeenCalled()
  })

  it('puts a failed one back in the queue without its old error', async () => {
    const result = await updateScheduledMessage(
      message({ id: 'm1', recipient: 'k@example.com', status: 'scheduled' })
    )
    expect(result.success).toBe(true)
    expect(db.scheduledMessage.update.mock.calls[0][0].data).toMatchObject({
      status: 'scheduled',
      errorMessage: null,
      recipient: 'k@example.com',
    })
  })
})
