// @vitest-environment node
/**
 * Scheduling a text to a customer with no phone number. It was accepted with
 * "Message scheduled", and failed on the day it should have reached them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  customer: { findFirst: vi.fn() },
  scheduledMessage: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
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
vi.mock('@/lib/features', () => ({ requireFeature: vi.fn() }))
vi.mock('@/lib/owned-records', () => ({
  assertOwnedCustomer: vi.fn(),
  assertOwnedVehicle: vi.fn(),
}))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Europe/Oslo' }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await vi.importActual<typeof import('next-intl')>('next-intl')
  const messages = (await import('../../../../messages/en/scheduledMessages.json')).default
  return {
    getTranslations: async (namespace: string) =>
      createTranslator({
        locale: 'en',
        messages: { scheduledMessages: messages },
        namespace: namespace as 'scheduledMessages',
      }),
  }
})
vi.mock('@/features/sms/Lib/smsRefusalText.server', () => ({ smsRefusalForPerson: vi.fn() }))
vi.mock('@/features/scheduled-messages/Lib/dispatchScheduledMessage', () => ({}))

import {
  createScheduledMessage,
  updateScheduledMessage,
} from '@/features/scheduled-messages/Actions/scheduledMessageActions'

const NORA = { id: 'c1', name: 'Nora Lind', email: 'nora@example.com', phone: null }
const schedule = (over: object) =>
  createScheduledMessage({
    channel: 'sms',
    body: 'Your car is ready',
    customerId: 'c1',
    sendAt: '2099-01-01T09:00',
    frequency: 'once',
    ...over,
  })

beforeEach(() => {
  vi.clearAllMocks()
  db.customer.findFirst.mockResolvedValue({ ...NORA, telegramChatId: null })
  db.scheduledMessage.create.mockResolvedValue({ id: 'm1' })
  db.scheduledMessage.update.mockResolvedValue({ id: 'm1' })
  db.scheduledMessage.findFirst.mockResolvedValue({
    id: 'm1',
    channel: 'email',
    recipient: null,
    customerId: 'c1',
  })
})

describe('a message to a customer who cannot be reached that way', () => {
  it('is refused, with what is missing', async () => {
    expect(await schedule({ channel: 'sms' })).toEqual({
      success: false,
      error: 'Nora Lind has no phone number. Add one to the customer, or type where to send it.',
    })
    expect((await schedule({ channel: 'whatsapp' })).error).toMatch(/no phone number/)
    expect((await schedule({ channel: 'telegram' })).error).toMatch(/not connected to Telegram/)
    expect(db.scheduledMessage.create).not.toHaveBeenCalled()
  })

  it('is refused when the way it is sent is changed', async () => {
    const result = await updateScheduledMessage({ id: 'm1', channel: 'sms' })
    expect(result.error).toMatch(/no phone number/)
    expect(db.scheduledMessage.update).not.toHaveBeenCalled()
  })
})

describe('a message that has somewhere to go', () => {
  it('is scheduled: on file, typed by hand, or an in-app note', async () => {
    expect(await schedule({ channel: 'email', subject: 'Ready' })).toMatchObject({ success: true })
    expect(await schedule({ channel: 'sms', recipient: '+4790000000' })).toMatchObject({
      success: true,
    })
    expect(await schedule({ channel: 'in_app' })).toMatchObject({ success: true })
  })

  it('can have its time moved', async () => {
    expect(await updateScheduledMessage({ id: 'm1', sendAt: '2099-02-01T09:00' })).toMatchObject({
      success: true,
    })
  })
})
