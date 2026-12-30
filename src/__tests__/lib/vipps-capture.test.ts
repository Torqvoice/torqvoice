import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VippsProvider } from '@/lib/payment-providers/vipps'

/**
 * A Vipps payment is only reserved when the customer approves it. The money
 * reaches the workshop once it is captured, so an invoice may not read as
 * paid before that.
 */

const REFERENCE = 'inv-sr_1-1700000000000'
const nok = (value: number) => ({ currency: 'NOK', value })

const aggregate = (authorized: number, captured = 0, cancelled = 0) => ({
  authorizedAmount: nok(authorized),
  capturedAmount: nok(captured),
  cancelledAmount: nok(cancelled),
  refundedAmount: nok(0),
})

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const fetchMock = vi.fn<typeof fetch>()

/** Vipps with one payment in the given state; `capture` answers the capture call. */
function vippsWith(payment: object, capture: () => Response = () => answer({}, 500)) {
  fetchMock.mockImplementation(async (url) => {
    const path = String(url)
    if (path.endsWith('/accesstoken/get')) return answer({ access_token: 'token' })
    if (path.endsWith('/capture')) return capture()
    return answer({
      reference: REFERENCE,
      amount: nok(125050),
      metadata: { serviceRecordId: 'sr_1', orgId: 'org_1' },
      ...payment,
    })
  })
}

const captures = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/capture'))

const provider = new VippsProvider({
  clientId: 'id',
  clientSecret: 'secret',
  subscriptionKey: 'key',
  merchantSerialNumber: '123456',
  useTestMode: true,
})

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('a Vipps payment the customer has approved', () => {
  it('is collected in full before it counts as paid', async () => {
    vippsWith({ state: 'AUTHORIZED', aggregate: aggregate(125050) }, () =>
      answer({ aggregate: aggregate(125050, 125050) })
    )

    const result = await provider.verifyPayment(REFERENCE)

    expect(result).toMatchObject({ paid: true, amount: 1250.5, serviceRecordId: 'sr_1' })
    expect(captures()).toHaveLength(1)
    const [url, init] = captures()[0]
    expect(url).toBe(`https://apitest.vipps.no/epayment/v1/payments/${REFERENCE}/capture`)
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ modificationAmount: nok(125050) })
  })

  it('is one capture for Vipps when two reports of it arrive together', async () => {
    vippsWith({ state: 'AUTHORIZED', aggregate: aggregate(125050) }, () =>
      answer({ aggregate: aggregate(125050, 125050) })
    )

    await Promise.all([provider.verifyPayment(REFERENCE), provider.verifyPayment(REFERENCE)])

    const keys = captures().map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
    expect(keys).toHaveLength(2)
    expect(new Set(keys).size).toBe(1)
  })

  it('is not collected again once it has been', async () => {
    vippsWith({ state: 'AUTHORIZED', aggregate: aggregate(125050, 125050) })

    expect(await provider.verifyPayment(REFERENCE)).toMatchObject({ paid: true, amount: 1250.5 })
    expect(captures()).toHaveLength(0)
  })

  it('is not paid when the money could not be collected', async () => {
    vippsWith({ state: 'AUTHORIZED', aggregate: aggregate(125050) }, () =>
      answer({ title: 'Reservation expired' }, 400)
    )

    await expect(provider.verifyPayment(REFERENCE)).rejects.toThrow('Vipps capture failed: 400')
  })

  it('is not paid when the reservation was let go', async () => {
    vippsWith({ state: 'AUTHORIZED', aggregate: aggregate(125050, 0, 125050) })

    expect(await provider.verifyPayment(REFERENCE)).toMatchObject({ paid: false, amount: 0 })
    expect(captures()).toHaveLength(0)
  })
})

it('leaves a payment the customer has not approved alone', async () => {
  for (const state of ['CREATED', 'ABORTED', 'EXPIRED', 'TERMINATED']) {
    vippsWith({ state, aggregate: aggregate(0) })
    expect(await provider.verifyPayment(REFERENCE)).toMatchObject({ paid: false })
  }
  expect(captures()).toHaveLength(0)
})
