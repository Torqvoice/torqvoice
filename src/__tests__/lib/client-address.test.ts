// @vitest-environment node
import { createServer, request as httpRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  installClientAddress,
  parseTrustedProxies,
  resolveClientAddress,
} from '@/lib/client-address'

/**
 * Whose address a request is counted under. The headers are believed only
 * from a proxy, and a proxy is told by where the connection comes from.
 */

const beside = parseTrustedProxies(undefined)

describe('the address of a visitor', () => {
  it('is their own when they reach the app directly, whatever headers they send', () => {
    vi.spyOn(console, 'warn').mockReturnValue(undefined)
    for (const n of [1, 2, 3]) {
      const headers = { 'x-real-ip': `10.9.8.${n}`, 'x-forwarded-for': `10.9.7.${n}` }
      expect(resolveClientAddress('203.0.113.9', headers, beside)).toBe('203.0.113.9')
    }
    expect(resolveClientAddress('::ffff:203.0.113.9', {}, beside)).toBe('203.0.113.9')
  })

  it('is what nginx in the next container says', () => {
    const headers = { 'x-real-ip': '198.51.100.4', 'x-forwarded-for': '6.6.6.6, 198.51.100.4' }
    expect(resolveClientAddress('::ffff:172.18.0.3', headers, beside)).toBe('198.51.100.4')
  })

  it('is what Caddy saw, not the X-Real-IP it passed through', () => {
    const headers = { 'x-real-ip': '6.6.6.6', 'x-forwarded-for': '198.51.100.4' }
    expect(resolveClientAddress('172.18.0.3', headers, beside)).toBe('198.51.100.4')
  })

  it('is X-Real-IP behind a proxy that sends nothing else', () => {
    expect(resolveClientAddress('127.0.0.1', { 'x-real-ip': '198.51.100.4' }, beside)).toBe(
      '198.51.100.4'
    )
  })

  it('falls back to the connection when the headers hold no address', () => {
    const headers = { 'x-real-ip': 'me', 'x-forwarded-for': 'unknown' }
    expect(resolveClientAddress('192.168.1.20', headers, beside)).toBe('192.168.1.20')
  })
})

describe('TRUSTED_PROXIES', () => {
  const headers = { 'x-forwarded-for': '198.51.100.4' }

  it('adds a proxy on a public address', () => {
    const list = parseTrustedProxies('private, 203.0.113.0/28')
    expect(resolveClientAddress('203.0.113.7', headers, list)).toBe('198.51.100.4')
    expect(resolveClientAddress('10.0.0.2', headers, list)).toBe('198.51.100.4')
  })

  it('trusts nobody when set to none', () => {
    const list = parseTrustedProxies('none')
    expect(resolveClientAddress('172.18.0.1', headers, list)).toBe('172.18.0.1')
  })

  it('skips an entry it cannot read rather than refusing to start', () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue(undefined)
    const list = parseTrustedProxies('nginx, 203.0.113.7')
    expect(resolveClientAddress('203.0.113.7', headers, list)).toBe('198.51.100.4')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"nginx"'))
  })
})

describe('on a running server', () => {
  let server: Server | undefined
  afterEach(() => {
    server?.close()
    vi.unstubAllEnvs()
  })

  it('overwrites the X-Real-IP a caller sent before the app reads it', async () => {
    vi.stubEnv('TRUSTED_PROXIES', 'none')
    installClientAddress()
    server = createServer((req, res) => res.end(String(req.headers['x-real-ip'])))
    await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done))
    const { port } = server.address() as AddressInfo

    const seen = await new Promise<string>((resolve, reject) => {
      httpRequest({ port, host: '127.0.0.1', headers: { 'x-real-ip': '6.6.6.6' } }, (res) => {
        let body = ''
        res.on('data', (chunk) => {
          body += chunk
        })
        res.on('end', () => resolve(body))
      })
        .on('error', reject)
        .end()
    })
    expect(seen).toBe('127.0.0.1')
  })
})
