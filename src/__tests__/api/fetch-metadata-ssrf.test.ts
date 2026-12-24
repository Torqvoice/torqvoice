/**
 * Regression guard for the SSRF fix in POST /api/protected/fetch-metadata
 * (GHSA-cpp2-8rm9-f8c5). Locks in that:
 *   - the SSRF guard runs on the initial URL AND every redirect hop,
 *   - redirects are followed by the route, one checked hop at a time,
 *   - a blocked target (direct or via redirect) is rejected before fetch,
 *   - legitimate direct + redirecting URLs still return parsed metadata.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', () => ({
  auth: { api: { getSession: vi.fn() } },
}))

vi.mock('next/headers', () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}))

vi.mock('@/features/webhooks/Lib/ssrf', () => ({
  checkWebhookUrl: vi.fn(),
}))

const mockFetch = vi.hoisted(() => vi.fn())
vi.mock('@/lib/guarded-fetch.server', () => ({
  guardedFetch: mockFetch,
  PrivateAddressError: class PrivateAddressError extends Error {},
}))

import { auth } from '@/lib/auth'
import { PrivateAddressError } from '@/lib/guarded-fetch.server'
import { headers } from 'next/headers'
import { checkWebhookUrl } from '@/features/webhooks/Lib/ssrf'
import { POST } from '@/app/api/protected/fetch-metadata/route'
import type { NextRequest } from 'next/server'

const mockGetSession = vi.mocked(auth.api.getSession)
const mockCheck = vi.mocked(checkWebhookUrl)

function req(url: unknown): NextRequest {
  return { json: async () => ({ url }) } as unknown as NextRequest
}

function res(status: number, headers: Record<string, string> = {}, body = ''): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(headers),
    text: async () => body,
  } as unknown as Response
}

beforeEach(() => {
  vi.resetAllMocks()
  // resetAllMocks wipes implementations, so re-establish the default mocks.
  vi.mocked(headers).mockResolvedValue(new Headers())
  mockGetSession.mockResolvedValue({ user: { id: 'user-1' } } as never)
})

describe('POST /api/protected/fetch-metadata — SSRF guard', () => {
  it('returns 401 when unauthenticated (and never fetches)', async () => {
    mockGetSession.mockResolvedValue(null as never)
    const r = await POST(req('http://internal.local'))
    expect(r.status).toBe(401)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('rejects a blocked target with 400 and never fetches it', async () => {
    mockCheck.mockResolvedValue({ ok: false, reason: 'private_ip' })
    const r = await POST(req('http://169.254.169.254/latest/meta-data/'))
    expect(r.status).toBe(400)
    expect(await r.json()).toEqual({ code: 'not_allowed', error: 'This URL is not allowed.' })
    expect(mockCheck).toHaveBeenCalledWith('http://169.254.169.254/latest/meta-data/')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('returns parsed metadata for a legitimate direct URL', async () => {
    mockCheck.mockResolvedValue({ ok: true })
    mockFetch.mockResolvedValue(
      res(200, { 'content-type': 'text/html' }, '<title>Example Domain</title>')
    )
    const r = await POST(req('https://example.com'))
    expect(r.status).toBe(200)
    expect((await r.json()).name).toBe('Example Domain')
  })

  it('follows a redirect and validates EVERY hop', async () => {
    mockCheck.mockResolvedValue({ ok: true })
    mockFetch
      .mockResolvedValueOnce(res(301, { location: 'https://final.example/page' }))
      .mockResolvedValueOnce(res(200, { 'content-type': 'text/html' }, '<title>Final Page</title>'))

    const r = await POST(req('http://start.example'))

    expect(r.status).toBe(200)
    expect((await r.json()).name).toBe('Final Page')
    expect(mockFetch).toHaveBeenCalledTimes(2)
    // Guard ran on both the initial URL and the redirect target.
    expect(mockCheck).toHaveBeenCalledWith('http://start.example')
    expect(mockCheck).toHaveBeenCalledWith('https://final.example/page')
  })

  it('blocks a redirect that points at an internal target (no second fetch)', async () => {
    mockCheck
      .mockResolvedValueOnce({ ok: true }) // initial public URL
      .mockResolvedValueOnce({ ok: false, reason: 'private_ip' }) // redirect target
    mockFetch.mockResolvedValueOnce(res(302, { location: 'http://127.0.0.1:5432/' }))

    const r = await POST(req('http://start.example'))

    expect(r.status).toBe(400)
    expect(mockFetch).toHaveBeenCalledTimes(1) // never fetched the internal target
    expect(mockCheck).toHaveBeenCalledWith('http://127.0.0.1:5432/')
  })

  it('gives the same answer when the connection itself is refused', async () => {
    mockCheck.mockResolvedValue({ ok: true })
    mockFetch.mockRejectedValue(new PrivateAddressError('resolves_private'))
    const r = await POST(req('http://start.example'))
    expect(r.status).toBe(400)
    expect(await r.json()).toEqual({ code: 'not_allowed', error: 'This URL is not allowed.' })
  })

  it('stops with 422 on a redirect loop instead of following forever', async () => {
    mockCheck.mockResolvedValue({ ok: true })
    let n = 0
    mockFetch.mockImplementation(async () => res(302, { location: `https://hop.example/${n++}` }))
    const r = await POST(req('http://start.example'))
    expect(r.status).toBe(422)
    expect(await r.json()).toEqual({ code: 'too_many_redirects', error: 'Too many redirects' })
  })
})

/**
 * The part form shows its own translated note for a lookup that found nothing,
 * so every failure carries a code it can tell apart; the English `error` is
 * only there for other callers. A supplier behind a bot check is the one the
 * form treats differently: it stops offering Fetch for that link.
 */
describe('POST /api/protected/fetch-metadata, why a lookup found nothing', () => {
  beforeEach(() => {
    mockCheck.mockResolvedValue({ ok: true })
  })

  it.each([
    ['a Cloudflare challenge', res(403, { 'cf-mitigated': 'challenge' })],
    ['a 503 challenge page', res(503, { 'cf-mitigated': 'challenge', server: 'cloudflare' })],
    ['a 403 served by Cloudflare', res(403, { server: 'cloudflare' })],
  ])('answers bot_protected for %s', async (_what, response) => {
    mockFetch.mockResolvedValue(response)
    const r = await POST(req('https://supplier.example/parts/1'))
    expect(r.status).toBe(422)
    expect(await r.json()).toEqual({
      code: 'bot_protected',
      error: 'This site has bot protection. Please fill in the fields manually.',
    })
  })

  it('answers http_error when the site itself refuses, with no bot check involved', async () => {
    mockFetch.mockResolvedValue(res(403, { server: 'nginx' }))
    const r = await POST(req('https://supplier.example/parts/1'))
    expect(r.status).toBe(422)
    expect(await r.json()).toEqual({ code: 'http_error', error: 'Failed to fetch URL (403)' })
  })

  it('answers not_html for a link to something other than a page', async () => {
    mockFetch.mockResolvedValue(res(200, { 'content-type': 'application/pdf' }))
    const r = await POST(req('https://supplier.example/datasheet.pdf'))
    expect(r.status).toBe(422)
    expect(await r.json()).toEqual({ code: 'not_html', error: 'URL does not return HTML content' })
  })

  it('answers timeout when the site takes too long', async () => {
    mockFetch.mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    const r = await POST(req('https://supplier.example/parts/1'))
    expect(r.status).toBe(422)
    expect(await r.json()).toEqual({ code: 'timeout', error: 'Request timed out' })
  })

  it('answers fetch_failed when the site cannot be reached at all', async () => {
    mockFetch.mockRejectedValue(new TypeError('fetch failed'))
    const r = await POST(req('https://supplier.example/parts/1'))
    expect(r.status).toBe(422)
    expect(await r.json()).toEqual({ code: 'fetch_failed', error: 'Failed to fetch metadata' })
  })
})
