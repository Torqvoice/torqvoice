/**
 * A send to Billit goes once. Billit delivers a second copy of a document
 * sent again, Idempotent-Key or not (sandbox, 2 Dec 2026), so a server error
 * or an answer that never came is not repeated by the HTTP client: the send
 * is left uncertain, for the workshop to send again only on purpose. Reads
 * are still repeated.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('server-only', () => ({}))

const { createConnectorHttp } = await import('@/features/integrations/Lib/http')
const { connector } = await import('@/integrations/billit/server')
const { ConnectorHttpError } = await import('@/features/integrations/Lib/types')

function billitContext() {
  const http = createConnectorHttp({
    connectionId: 'c1',
    credentials: { apiKey: 'k', partyId: '1205643' },
    auth: { headers: () => ({}) },
    log: () => Promise.resolve(),
    shouldRetry: connector.shouldRetry?.bind(connector),
  })
  return {
    http,
    credentials: { apiKey: 'k', partyId: '1205643' },
    connection: { settings: { environment: 'sandbox' } },
    log: () => Promise.resolve(),
  } as unknown as Parameters<NonNullable<typeof connector.sendEInvoice>>[0]
}

const request = {
  xml: '<Invoice/>',
  kind: 'invoice' as const,
  number: '2027-1043',
  sender: '0192:910079190',
  receiver: '0192:910142542',
  idempotencyKey: 'row1',
}

afterEach(() => vi.restoreAllMocks())

describe('a send to Billit', () => {
  it('is not repeated after a server error, and does not count as refused', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('Bad gateway', { status: 502 }))
    const sent = connector.sendEInvoice?.(billitContext(), request)
    await expect(sent).rejects.toBeInstanceOf(ConnectorHttpError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('is not repeated when the answer never came', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'))
    await expect(connector.sendEInvoice?.(billitContext(), request)).rejects.toThrow('fetch failed')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('is not repeated after a 429 either: that comes back as a refusal, nothing went out', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{"errors":[{"Code":"TooManyRequests","Description":"Slow down"}]}', {
        status: 429,
      })
    )
    await expect(connector.sendEInvoice?.(billitContext(), request)).rejects.toThrow('Slow down')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('leaves reads to be repeated as before', () => {
    expect(connector.shouldRetry?.(503, '', 'GET')).toBe(true)
    expect(connector.shouldRetry?.(0, '', 'GET')).toBe(true)
    expect(connector.shouldRetry?.(503, '', 'POST')).toBe(false)
    expect(connector.shouldRetry?.(0, '', 'POST')).toBe(false)
  })
})
