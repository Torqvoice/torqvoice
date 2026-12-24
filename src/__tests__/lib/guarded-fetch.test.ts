// @vitest-environment node
/**
 * Requests to an address a workshop typed: links to a supplier's page and
 * webhook targets. `localhost` stands in for a name that passed the check up
 * front and gives a private address when the connection is made.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({
  db: {
    webhookDelivery: { updateMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    webhook: { update: vi.fn() },
  },
}))
vi.mock('@/features/webhooks/Lib/ssrf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/webhooks/Lib/ssrf')>()
  return { ...actual, checkWebhookUrl: vi.fn(async () => ({ ok: true })) }
})

import { deliverOnce } from '@/features/webhooks/Lib/deliver'
import { db } from '@/lib/db'
import { guardedFetch } from '@/lib/guarded-fetch.server'

let server: Server
let port = 0
let requests: string[] = []
const routes: Record<string, (res: ServerResponse, req: IncomingMessage) => void> = {
  '/page': (res) => res.setHeader('content-type', 'text/html').end('<title>Brake pad</title>'),
  '/gzip': (res) =>
    res.setHeader('content-encoding', 'gzip').end(gzipSync('<title>Brake pad</title>')),
  '/moved': (res) => res.writeHead(302, { location: '/page' }).end('moved'),
  '/huge': (res) => res.end('x'.repeat(500_000)),
  '/bomb': (res) => res.setHeader('content-encoding', 'gzip').end(gzipSync('x'.repeat(5_000_000))),
  '/slow': (res) => {
    res.write('<title>')
  },
  '/echo': (res, req) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => res.end(`${req.method} ${req.headers['x-event']} ${body}`))
  },
}

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push(req.url ?? '')
    routes[req.url ?? '']?.(res, req)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})
beforeEach(() => {
  requests = []
  vi.clearAllMocks()
})
afterEach(() => vi.unstubAllEnvs())

const get = (path: string, host = 'localhost', maxBytes = 1000) =>
  guardedFetch(`http://${host}:${port}${path}`, { signal: AbortSignal.timeout(3000), maxBytes })

describe('a request to an address the workshop typed', () => {
  it('never reaches a private address, by name or written out', async () => {
    await expect(get('/page')).rejects.toThrow('resolves_private')
    await expect(get('/page', '127.0.0.1')).rejects.toThrow('private_ip')
    await expect(get('/page', '[::1]')).rejects.toThrow('private_ip')
    expect(requests).toEqual([])
  })

  describe('that is allowed', () => {
    beforeEach(() => vi.stubEnv('WEBHOOKS_ALLOW_PRIVATE_TARGETS', 'true'))

    it('gives the page back, compressed or not', async () => {
      for (const path of ['/page', '/gzip']) {
        const res = await get(path)
        expect([res.status, await res.text()]).toEqual([200, '<title>Brake pad</title>'])
      }
    })

    it('sends a body and its headers', async () => {
      const res = await guardedFetch(`http://localhost:${port}/echo`, {
        method: 'POST',
        headers: { 'x-event': 'invoice.paid' },
        body: '{"total":"100 æøå"}',
        signal: AbortSignal.timeout(3000),
        maxBytes: 1000,
      })
      expect(await res.text()).toBe('POST invoice.paid {"total":"100 æøå"}')
    })

    it('hands a redirect back instead of following it', async () => {
      const res = await get('/moved')
      expect([res.status, res.headers.get('location')]).toEqual([302, '/page'])
      expect(requests).toEqual(['/moved'])
    })

    it('stops reading at the limit, counted after decompression', async () => {
      expect(await (await get('/huge')).text()).toHaveLength(1000)
      expect(await (await get('/bomb')).text()).toHaveLength(1000)
    })

    it('gives up on a server that answers and then never finishes', async () => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 100)
      const slow = guardedFetch(`http://localhost:${port}/slow`, {
        signal: controller.signal,
        maxBytes: 1000,
      })
      await expect(slow).rejects.toMatchObject({ name: 'AbortError' })
    })
  })
})

describe('delivering a webhook', () => {
  beforeEach(() => {
    vi.mocked(db.webhookDelivery.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(db.webhook.update).mockResolvedValue({ failureCount: 1 } as never)
    vi.mocked(db.webhookDelivery.findUnique).mockResolvedValue({
      id: 'del-1',
      webhookId: 'hook-1',
      event: 'invoice.paid',
      payload: '{}',
      attempt: 0,
      maxAttempts: 5,
      webhook: { id: 'hook-1', isActive: true, secret: 's', url: `http://localhost:${port}/page` },
    } as never)
  })

  it('fails for good, storing no answer, when the name leads to a private address', async () => {
    await deliverOnce('del-1')

    expect(requests).toEqual([])
    expect(db.webhookDelivery.update).toHaveBeenLastCalledWith({
      where: { id: 'del-1' },
      data: expect.objectContaining({
        status: 'failed',
        responseBody: null,
        errorMessage: 'target rejected: resolves_private',
        nextRetryAt: null,
      }),
    })
  })

  it('stores the answer of one that may be reached', async () => {
    vi.stubEnv('WEBHOOKS_ALLOW_PRIVATE_TARGETS', 'true')
    await deliverOnce('del-1')

    expect(db.webhookDelivery.update).toHaveBeenLastCalledWith({
      where: { id: 'del-1' },
      data: expect.objectContaining({
        status: 'success',
        statusCode: 200,
        responseBody: '<title>Brake pad</title>',
      }),
    })
  })
})
