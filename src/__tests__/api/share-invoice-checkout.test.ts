/**
 * @vitest-environment node
 *
 * Paying a shared invoice online. An invoice whose instalments add up to its
 * total takes no further payment, though binary addition puts 90.09 + 210.20
 * a hair under 300.29.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const findUnique = vi.fn()
vi.mock('@/lib/db', () => ({
  db: { serviceRecord: { findUnique: (...args: unknown[]) => findUnique(...args) } },
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => null }))
vi.mock('@/lib/portal-slug', () => ({ resolvePortalOrg: async () => ({ id: 'org-1' }) }))
vi.mock('@/lib/share-link-route', () => ({ refuseClosedShareLink: async () => null }))
vi.mock('@/lib/features', () => ({ getFeatures: async () => ({ payments: true }) }))
vi.mock('@/features/integrations/Lib/connections', () => ({ writeLog: vi.fn() }))
vi.mock('@/features/integrations/Lib/payments', () => ({
  PAYMENT_CONNECTOR_IDS: ['stripe'],
  isOffered: () => true,
  // Not connected: a request that gets this far was let past the balance.
  paymentProviderFor: async () => null,
}))

import { POST } from '@/app/api/public/share/invoice/[orgId]/[token]/checkout/route'

function pay(amount: number, payments: number[]) {
  findUnique.mockResolvedValue({
    id: 'rec-1',
    organizationId: 'org-1',
    status: 'completed',
    totalAmount: 300.29,
    cost: 0,
    manuallyPaid: false,
    payments: payments.map((value) => ({ amount: value })),
    partItems: [],
    laborItems: [],
  })
  return POST(
    new Request('https://app.test/checkout', {
      method: 'POST',
      body: JSON.stringify({ provider: 'stripe', amount }),
    }),
    { params: Promise.resolve({ orgId: 'org-1', token: 'tok-1' }) }
  )
}

beforeEach(() => vi.clearAllMocks())

describe('the checkout of a shared invoice', () => {
  it('refuses an invoice its instalments already cover', async () => {
    const response = await pay(0.01, [90.09, 210.2])
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Invoice is already paid in full')
  })

  it('takes what is left of one partly paid', async () => {
    const response = await pay(210.2, [90.09])
    expect((await response.json()).error).toContain('is not enabled')
  })

  it('marks what changed since the page was opened, so the page reads itself again', async () => {
    // Paid meanwhile, partly paid meanwhile, and the vendor switched off.
    for (const [amount, payments] of [
      [300.29, [300.29]],
      [300.29, [100]],
      [200.29, [100]],
    ] as [number, number[]][]) {
      const response = await pay(amount, payments)
      expect(response.status).toBe(400)
      expect((await response.json()).code).toBe('changed')
    }
  })
})
