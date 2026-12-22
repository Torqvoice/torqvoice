/**
 * @vitest-environment node
 *
 * A customer's online payment is told to the workshop once, whichever report
 * of it arrives first: the vendor's webhook, or the customer's own browser
 * coming back to the invoice. Telling means the bell, the connected
 * accounting system and the workshop's outgoing webhooks, which hear the same
 * event a payment taken at the desk gives. It used to be only the bell, and
 * only when the browser won.
 */
import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, payments, stripe, verifyPayment, notify } = vi.hoisted(() => ({
  db: {
    serviceRecord: { findUnique: vi.fn(), findFirst: vi.fn() },
    payment: { createManyAndReturn: vi.fn(), findFirst: vi.fn() },
    appSetting: { findMany: vi.fn() },
    auditLog: { create: vi.fn() },
  },
  payments: { paymentProviderFor: vi.fn(), PAYMENT_CONNECTOR_IDS: ['stripe', 'paystack'] },
  stripe: { retrieve: vi.fn() },
  verifyPayment: vi.fn(),
  notify: vi.fn(),
}))

// The real one: the bell's words and the event's sentence come from the messages.
vi.unmock('next-intl')
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('@/features/integrations/Lib/payments', () => payments)
vi.mock('@/lib/payment-providers/vendor-hosts', () => ({
  stripeClient: () => ({ checkout: { sessions: { retrieve: stripe.retrieve } } }),
}))
vi.mock('@/lib/payment-providers/paystack', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/payment-providers/paystack')>()
  return {
    ...actual,
    PaystackProvider: class {
      lookup(reference: string) {
        return verifyPayment(reference)
      }
    },
  }
})
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn(() => null) }))
vi.mock('@/lib/portal-slug', () => ({ resolvePortalOrg: vi.fn(async () => null) }))
vi.mock('@/lib/share-link-route', () => ({ refuseClosedShareLink: vi.fn(async () => null) }))

import { POST as verifyPost } from '@/app/api/public/share/invoice/[orgId]/[token]/verify/route'
import { POST as paypalPost } from '@/app/api/webhooks/paypal/route'
import { POST as paystackPost } from '@/app/api/webhooks/paystack/route'
import { POST as stripePost } from '@/app/api/webhooks/stripe/route'
import { POST as vippsPost } from '@/app/api/webhooks/vipps/route'
import { notifyIntegrations } from '@/features/integrations/Lib/events'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { dispatchWebhookEvent } from '@/features/webhooks/Lib/dispatcher'

const ORG = 'org_1'
const KEY = 'sk_test_workshop'

function json(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://app.test${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

const metadata = { orgId: ORG, serviceRecordId: 'sr_1' }

/** Every way an online payment is reported, by the vendor whose name it is booked under. */
const reports = {
  'the Stripe webhook': {
    provider: 'stripe',
    send: () =>
      stripePost(
        json('/api/webhooks/stripe', {
          type: 'checkout.session.completed',
          data: { object: { id: 'cs_1', metadata } },
        })
      ),
  },
  'the PayPal webhook': {
    provider: 'paypal',
    send: () =>
      paypalPost(
        json('/api/webhooks/paypal', {
          event_type: 'PAYMENT.CAPTURE.COMPLETED',
          resource: { id: 'order_1', custom_id: `sr_1:${ORG}` },
        })
      ),
  },
  'the Vipps webhook': {
    provider: 'vipps',
    send: () => vippsPost(json('/api/webhooks/vipps', { reference: 'inv-sr_1-1', metadata })),
  },
  'the Paystack webhook': {
    provider: 'paystack',
    send: () => {
      const body = { event: 'charge.success', data: { reference: 'inv-sr_1-1', metadata } }
      const signature = createHmac('sha512', KEY).update(JSON.stringify(body)).digest('hex')
      return paystackPost(
        json('/api/webhooks/paystack', body, { 'x-paystack-signature': signature })
      )
    },
  },
  "the customer's browser": {
    provider: 'stripe',
    send: () =>
      verifyPost(
        json('/api/public/share/invoice/org_1/tok/verify', {
          provider: 'stripe',
          externalId: 'cs_1',
        }),
        { params: Promise.resolve({ orgId: ORG, token: 'tok' }) }
      ),
  },
}

const settings = (values: Record<string, string>) =>
  db.appSetting.findMany.mockResolvedValue(
    Object.entries(values).map(([key, value]) => ({ key, value }))
  )

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const record = {
    id: 'sr_1',
    organizationId: ORG,
    vehicleId: 'v_1',
    invoiceNumber: 'INV-1001',
    title: 'Brake service',
    customer: { name: 'Kari Nordmann' },
    vehicle: { id: 'v_1', customer: null },
  }
  db.serviceRecord.findUnique.mockResolvedValue(record)
  db.serviceRecord.findFirst.mockResolvedValue(record)
  // The table keeps one row per vendor payment: the first report writes it.
  let row: { id: string } | null = null
  db.payment.createManyAndReturn.mockImplementation(async () => {
    if (row) return []
    row = { id: 'pay_1' }
    return [row]
  })
  db.payment.findFirst.mockImplementation(async () => row)
  settings({ [SETTING_KEYS.CURRENCY_CODE]: 'GBP' })
  stripe.retrieve.mockResolvedValue({
    id: 'cs_1',
    metadata,
    payment_status: 'paid',
    amount_total: 40000,
    currency: 'gbp',
  })
  verifyPayment.mockResolvedValue({
    paid: true,
    amount: 400,
    serviceRecordId: 'sr_1',
    organizationId: ORG,
  })
  payments.paymentProviderFor.mockResolvedValue({
    setup: { credentials: { secretKey: KEY } },
    provider: { verifyPayment },
  })
  vi.mocked(notifyIntegrations).mockResolvedValue(undefined)
  vi.mocked(dispatchWebhookEvent).mockResolvedValue(undefined)
  notify.mockResolvedValue(undefined)
})

describe.each(Object.entries(reports))('an online payment first reported by %s', (_, report) => {
  it('is in the bell, naming who paid what for which invoice, and opens the job', async () => {
    expect((await report.send()).status).toBe(200)

    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith({
      organizationId: ORG,
      type: 'invoice_payment',
      title: 'Invoice Payment Received',
      message: 'Kari Nordmann paid £400.00 for invoice INV-1001',
      entityType: 'invoice',
      entityId: 'sr_1',
      entityUrl: '/vehicles/v_1/service/sr_1',
    })
  })

  it('reaches the connected accounting system', async () => {
    await report.send()

    expect(notifyIntegrations).toHaveBeenCalledTimes(1)
    expect(notifyIntegrations).toHaveBeenCalledWith({
      event: 'payment.create',
      organizationId: ORG,
      entity: 'Payment',
      entityId: 'pay_1',
    })
  })

  it("reaches the workshop's own webhooks, shaped as a payment taken at the desk", async () => {
    await report.send()

    expect(dispatchWebhookEvent).toHaveBeenCalledTimes(1)
    expect(dispatchWebhookEvent).toHaveBeenCalledWith({
      event: 'payment.create',
      organizationId: ORG,
      entity: 'Payment',
      entityId: 'pay_1',
      message: 'Recorded payment 400 for service INV-1001',
      // Nobody in the workshop took it.
      userId: null,
      data: {
        paymentId: 'pay_1',
        serviceRecordId: 'sr_1',
        amount: 400,
        method: report.provider,
        details: {
          key: 'payment_create',
          params: { amount: 400, currency: 'GBP', ref: 'INV-1001' },
        },
      },
    })
  })

  it('is still booked and answered when nobody can be told', async () => {
    notify.mockRejectedValue(new Error('bell down'))
    vi.mocked(notifyIntegrations).mockRejectedValue(new Error('queue down'))
    vi.mocked(dispatchWebhookEvent).mockRejectedValue(new Error('webhooks down'))
    db.appSetting.findMany.mockRejectedValue(new Error('settings down'))

    expect((await report.send()).status).toBe(200)
    expect(db.payment.createManyAndReturn).toHaveBeenCalledTimes(1)
  })
})

describe('a payment reported more than once', () => {
  it.each([
    ['the webhook first', ['the Stripe webhook', "the customer's browser"]],
    ['the browser first', ["the customer's browser", 'the Stripe webhook']],
  ] as const)('is told once with %s', async (_, order) => {
    for (const name of order) expect((await reports[name].send()).status).toBe(200)

    expect(notify).toHaveBeenCalledTimes(1)
    expect(notifyIntegrations).toHaveBeenCalledTimes(1)
    expect(dispatchWebhookEvent).toHaveBeenCalledTimes(1)
  })
})

describe('the words in the bell', () => {
  it("are in the workshop's language, not the paying customer's", async () => {
    settings({ [SETTING_KEYS.CURRENCY_CODE]: 'NOK', [SETTING_KEYS.WORKSHOP_LOCALE]: 'nb' })
    await reports['the Stripe webhook'].send()

    const { title, message } = notify.mock.calls[0][0]
    expect(title).toBe('Fakturabetaling mottatt')
    expect(message).toMatch(/^Kari Nordmann betalte .*400.* for faktura INV-1001$/)
  })
})
