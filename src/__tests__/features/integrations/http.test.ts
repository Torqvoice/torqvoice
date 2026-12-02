import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ db: {} }))

const { createConnectorHttp } = await import('@/features/integrations/Lib/http')

/**
 * The client labels a body as JSON when the caller did not say what it is.
 * A form has to be left alone: only fetch can write its content type, with
 * the boundary that separates the parts, and a file upload sent as JSON is
 * refused by the vendor.
 */
describe('connector http', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const client = () =>
    createConnectorHttp({
      connectionId: 'c1',
      credentials: { accessToken: 'tok' },
      auth: {},
      log: () => Promise.resolve(),
    })

  it('labels a text body as JSON and signs the request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'))
    await client().fetch('https://api.example.com/x', { method: 'POST', body: '{"a":1}' })
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers)
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('authorization')).toBe('Bearer tok')
  })

  it('leaves the content type of a form to fetch', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'))
    const form = new FormData()
    form.set('filename', 'INV-1.pdf')
    form.set('file', new Blob(['%PDF'], { type: 'application/pdf' }), 'INV-1.pdf')
    await client().fetch('https://api.example.com/upload', { method: 'POST', body: form })
    const init = fetchMock.mock.calls[0][1]
    expect(new Headers(init?.headers).has('content-type')).toBe(false)
    expect(init?.body).toBe(form)
  })

  /**
   * Every connector without its own shouldRetry (Fiken, Xero, QuickBooks,
   * Stripe and the rest) keeps the client's old behaviour: a 429 or 5xx and a
   * call with no answer are each tried four times in all, whatever the method.
   */
  describe('a connector with no say on retries', () => {
    const plainLogs: string[] = []
    const plain = () =>
      createConnectorHttp({
        connectionId: 'c3',
        credentials: { accessToken: 'tok' },
        auth: {},
        log: (_level, message) => {
          plainLogs.push(message)
          return Promise.resolve()
        },
      })

    it('sends a write again on a 5xx, three more times, and hands back the last answer', async () => {
      plainLogs.length = 0
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(
          async () =>
            new Response('{"message":"down"}', { status: 502, headers: { 'retry-after': '0' } })
        )
      const res = await plain().fetch('https://api.example.com/payments', {
        method: 'PUT',
        body: '{}',
      })
      expect(res.status).toBe(502)
      expect(fetchMock).toHaveBeenCalledTimes(4)
      expect(plainLogs).toEqual([
        'Retrying 502 from api.example.com',
        'Retrying 502 from api.example.com',
        'Retrying 502 from api.example.com',
      ])
    })

    it('sends a write again when no answer came back, then gives up with the error', async () => {
      vi.useFakeTimers()
      try {
        const fetchMock = vi
          .spyOn(globalThis, 'fetch')
          .mockRejectedValue(new TypeError('fetch failed'))
        const done = plain()
          .fetch('https://api.example.com/invoices', { method: 'POST', body: '{}' })
          .catch((err: Error) => err)
        await vi.advanceTimersByTimeAsync(20_000)
        expect(await done).toBeInstanceOf(TypeError)
        expect(fetchMock).toHaveBeenCalledTimes(4)
      } finally {
        vi.useRealTimers()
      }
    })

    it('retries a 429 on a read the same way', async () => {
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '0' } }))
        .mockResolvedValueOnce(new Response('{}'))
      const res = await plain().fetch('https://api.example.com/invoices')
      expect(res.status).toBe(200)
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })
  })

  describe('a connector that must not repeat a write', () => {
    const careful = () =>
      createConnectorHttp({
        connectionId: 'c2',
        credentials: { accessToken: 'tok' },
        auth: {},
        log: () => Promise.resolve(),
        shouldRetry: (status, _body, method) => method === 'GET' || status === 429,
      })

    it('gives a failed payment back at once instead of sending it again', async () => {
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response('{"message":"oops"}', { status: 502 }))
      const res = await careful().fetch('https://api.example.com/invoice/1/:payment', {
        method: 'PUT',
      })
      expect(res.status).toBe(502)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('does not send a write again when no answer came back', async () => {
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new TypeError('fetch failed'))
      await expect(
        careful().fetch('https://api.example.com/invoice', { method: 'POST', body: '{}' })
      ).rejects.toThrow('fetch failed')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('still retries a read', async () => {
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('', { status: 503, headers: { 'retry-after': '0' } }))
        .mockResolvedValueOnce(new Response('{}'))
      const res = await careful().fetch('https://api.example.com/invoice/1')
      expect(res.status).toBe(200)
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })
  })
})
