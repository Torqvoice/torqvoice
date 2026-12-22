/**
 * @vitest-environment node
 *
 * A received text finds its customer however the workshop typed the number,
 * opens on the Messages page from its notification, and follows the customer
 * once an unknown sender is added.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, notify, messaging } = vi.hoisted(() => ({
  db: {
    appSetting: { findUnique: vi.fn() },
    customer: { findFirst: vi.fn() },
    smsMessage: { create: vi.fn(), updateMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
  notify: vi.fn(),
  messaging: { organizationForWebhookSecret: vi.fn(), channelSetup: vi.fn() },
}))

vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('@/lib/backup/freeze', () => ({ isRestoring: vi.fn(() => false) }))
vi.mock('@/features/integrations/Lib/messaging', () => messaging)

import { claimSmsMessagesForCustomer, recordInboundSms } from '@/lib/sms-inbound'
import { POST as vonagePost } from '@/app/api/webhooks/sms/vonage/route'
import { POST as twilioPost } from '@/app/api/webhooks/sms/twilio/route'

const ORG = 'org_1'

/** The `phone` values the customer lookup accepted. */
function lookedUpNumbers(): string[] {
  const where = db.customer.findFirst.mock.calls[0][0].where
  expect(where.organizationId).toBe(ORG)
  return where.phone.in
}

beforeEach(() => {
  vi.clearAllMocks()
  db.appSetting.findUnique.mockResolvedValue({ value: '+1' })
  db.customer.findFirst.mockResolvedValue(null)
  db.$queryRaw.mockResolvedValue([])
  db.smsMessage.create.mockResolvedValue({ id: 'sms_1' })
  db.smsMessage.updateMany.mockResolvedValue({ count: 2 })
  messaging.organizationForWebhookSecret.mockResolvedValue(ORG)
  messaging.channelSetup.mockResolvedValue(null)
})

describe('recordInboundSms', () => {
  it('matches a customer saved without the country code', async () => {
    db.customer.findFirst.mockResolvedValue({ id: 'cust_1', name: 'Dana' })

    await recordInboundSms(ORG, { from: '+15551234567', to: '+15550000000', body: 'Is it ready?' })

    expect(lookedUpNumbers()).toEqual(
      expect.arrayContaining(['+15551234567', '5551234567', '0015551234567'])
    )
    expect(db.smsMessage.create.mock.calls[0][0].data).toMatchObject({
      direction: 'inbound',
      fromNumber: '+15551234567',
      customerId: 'cust_1',
    })
    expect(notify.mock.calls[0][0]).toMatchObject({
      message: 'Dana: Is it ready?',
      // The link an open SmsConversation listens for, to reload.
      entityUrl: '/messages?customerId=cust_1',
    })
  })

  it('links a text from an unknown number to that number’s thread, not to settings', async () => {
    await recordInboundSms(ORG, { from: '+15559876543', to: '', body: 'Hello' })

    expect(db.smsMessage.create.mock.calls[0][0].data.customerId).toBeUndefined()
    expect(notify.mock.calls[0][0]).toMatchObject({
      message: '+15559876543: Hello',
      entityUrl: '/messages?channel=sms&contact=%2B15559876543',
    })
  })

  it('matches a customer whose number was typed with spaces or brackets', async () => {
    db.$queryRaw.mockResolvedValue([{ id: 'cust_2', name: 'Robin', phone: '(555) 123-4567' }])

    await recordInboundSms(ORG, { from: '+15551234567', to: '', body: 'Hi' })

    // The digits compared: the sender's, with and without the country code.
    const digits = db.$queryRaw.mock.calls[0].slice(1).find(Array.isArray) as unknown as string[]
    expect(digits).toEqual(expect.arrayContaining(['15551234567', '5551234567']))
    expect(db.smsMessage.create.mock.calls[0][0].data.customerId).toBe('cust_2')
  })

  it('does not match a customer abroad whose number has the same digits', async () => {
    // 479-123-4567 in Arkansas, and a customer in Norway.
    db.$queryRaw.mockResolvedValue([{ id: 'cust_4', name: 'Kari', phone: '+47 912 34 567' }])

    await recordInboundSms(ORG, { from: '+14791234567', to: '', body: 'Hi' })

    expect(db.smsMessage.create.mock.calls[0][0].data.customerId).toBeUndefined()
  })

  it('still matches a customer saved from an older Vonage text, without the +', async () => {
    db.customer.findFirst.mockResolvedValue({ id: 'cust_3', name: 'Alex' })
    await recordInboundSms(ORG, { from: '+15551234567', to: '', body: 'Hi' })
    expect(lookedUpNumbers()).toContain('15551234567')
  })

  it('joins earlier texts the same unknown number sent without the + into one thread', async () => {
    await recordInboundSms(ORG, { from: '+15559876543', to: '', body: 'Hello again' })

    expect(db.smsMessage.updateMany).toHaveBeenCalledWith({
      where: {
        organizationId: ORG,
        customerId: null,
        direction: 'inbound',
        fromNumber: '15559876543',
      },
      data: { fromNumber: '+15559876543' },
    })
  })

  it('uses the workshop’s own country code for local forms', async () => {
    db.appSetting.findUnique.mockResolvedValue({ value: '+47' })

    await recordInboundSms(ORG, { from: '+4791234567', to: '', body: 'Hei' })

    expect(lookedUpNumbers()).toEqual(expect.arrayContaining(['91234567', '091234567']))
  })
})

describe('the Vonage webhook', () => {
  it('reads the sender as an international number although Vonage leaves out the +', async () => {
    db.customer.findFirst.mockResolvedValue({ id: 'cust_1', name: 'Dana' })

    await vonagePost(
      new Request('http://app.test/api/webhooks/sms/vonage?org_secret=s', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ msisdn: '15551234567', to: '15550000000', text: 'Hi' }),
      })
    )

    expect(lookedUpNumbers()).toEqual(expect.arrayContaining(['+15551234567', '5551234567']))
    expect(db.smsMessage.create.mock.calls[0][0].data).toMatchObject({
      fromNumber: '+15551234567',
      customerId: 'cust_1',
    })
  })
})

describe('the Twilio webhook', () => {
  it('files the text against the customer saved without the country code', async () => {
    db.customer.findFirst.mockResolvedValue({ id: 'cust_1', name: 'Dana' })

    await twilioPost(
      new Request('http://app.test/api/webhooks/sms/twilio?org_secret=s', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          From: '+15551234567',
          To: '+15550000000',
          Body: 'Thanks',
          MessageSid: 'SM1',
        }).toString(),
      })
    )

    expect(lookedUpNumbers()).toContain('5551234567')
    expect(db.smsMessage.create.mock.calls[0][0].data).toMatchObject({
      customerId: 'cust_1',
      providerMsgId: 'SM1',
    })
  })
})

describe('claimSmsMessagesForCustomer', () => {
  it('moves texts held under the number to the new customer', async () => {
    const result = await claimSmsMessagesForCustomer(ORG, 'cust_9', '(555) 123-4567')

    expect(result).toEqual({ claimed: 2 })
    const { where, data } = db.smsMessage.updateMany.mock.calls[0][0]
    expect(data).toEqual({ customerId: 'cust_9' })
    expect(where).toMatchObject({ organizationId: ORG, customerId: null })
    const inbound = where.OR.find((o: { direction: string }) => o.direction === 'inbound')
    // Stored now with its +, before with whatever the provider sent.
    expect(inbound.fromNumber.in).toEqual(expect.arrayContaining(['+15551234567', '15551234567']))
  })

  it('does nothing for a customer without a number', async () => {
    expect(await claimSmsMessagesForCustomer(ORG, 'cust_9', '  ')).toEqual({ claimed: 0 })
    expect(db.smsMessage.updateMany).not.toHaveBeenCalled()
  })
})
