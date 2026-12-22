// @vitest-environment node
/**
 * A vendor can turn an access token down before the hour it was given is up:
 * the grant was renewed elsewhere, or the vendor ended it early. The stored
 * expiry then says nothing, and what counts is whether the stored token is
 * still the one that was refused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({ credentials: {} as Record<string, unknown> }))

vi.mock('@/lib/db', () => ({
  db: {
    integrationConnection: {
      findUnique: vi.fn(async () => ({ credentials: store.credentials })),
      update: vi.fn(async ({ data }: { data: { credentials: Record<string, unknown> } }) => {
        store.credentials = data.credentials
        return {}
      }),
    },
  },
}))
vi.mock('@/features/integrations/Lib/vault', () => ({
  openCredentials: (value: unknown) => value,
  sealCredentials: (value: unknown) => value,
}))

import { createConnectorHttp } from '@/features/integrations/Lib/http'
import type { OAuth2Spec } from '@/features/integrations/Lib/oauth'

const TOKEN_URL = 'https://login.example.com/token'
const spec = {
  type: 'oauth2',
  authorizeUrl: 'https://login.example.com/authorize',
  tokenUrl: TOKEN_URL,
  scopes: [],
} as unknown as OAuth2Spec

const inAnHour = () => Date.now() + 3_600_000
const stored = (accessToken: string) => ({
  accessToken,
  refreshToken: `refresh-for-${accessToken}`,
  expiresAt: inAnHour(),
  clientId: 'app',
  clientSecret: 'secret',
})

/** The vendor: answers only the tokens it still honours, and hands out `new`. */
let honoured: Set<string>
let refreshes: string[]

beforeEach(() => {
  honoured = new Set(['new'])
  refreshes = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url) === TOKEN_URL) {
      refreshes.push(new URLSearchParams(String(init?.body)).get('refresh_token') ?? '')
      return new Response(
        JSON.stringify({ access_token: 'new', refresh_token: 'refresh-2', expires_in: 3600 })
      )
    }
    const token = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? ''
    return new Response('{}', { status: honoured.has(token) ? 200 : 401 })
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

const client = (accessToken: string) =>
  createConnectorHttp({
    connectionId: 'c1',
    credentials: stored(accessToken),
    auth: { oauth: spec },
    log: () => Promise.resolve(),
  })

describe('a token the vendor turns down before it expires', () => {
  it('is refreshed, and the call goes through', async () => {
    store.credentials = stored('old')
    const res = await client('old').fetch('https://api.example.com/invoices')
    expect(res.status).toBe(200)
    expect(refreshes).toEqual(['refresh-for-old'])
    expect(store.credentials).toMatchObject({ accessToken: 'new', refreshToken: 'refresh-2' })
  })

  it('is not refreshed again when somebody already has', async () => {
    store.credentials = stored('new')
    const res = await client('old').fetch('https://api.example.com/invoices')
    expect(res.status).toBe(200)
    expect(refreshes).toEqual([])
  })

  it('is refreshed once for two calls turned down together', async () => {
    store.credentials = stored('old')
    const [a, b] = await Promise.all([
      client('old').fetch('https://api.example.com/invoices'),
      client('old').fetch('https://api.example.com/payments'),
    ])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(refreshes).toEqual(['refresh-for-old'])
  })

  it('is not refreshed again for a call that was still under way when it was', async () => {
    store.credentials = stored('old')
    const http = client('old')
    const answer = vi.mocked(globalThis.fetch).getMockImplementation() as typeof fetch
    let refuseSlowCall: () => void = () => undefined
    const refreshed = new Promise<void>((resolve) => {
      refuseSlowCall = resolve
    })
    let held = false
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const res = await answer(url, init)
      if (String(url).endsWith('/slow') && !held) {
        held = true
        await refreshed
      }
      return res
    })

    const slow = http.fetch('https://api.example.com/slow')
    expect((await http.fetch('https://api.example.com/quick')).status).toBe(200)
    refuseSlowCall()
    expect((await slow).status).toBe(200)
    expect(refreshes).toEqual(['refresh-for-old'])
  })

  it('gives the refusal back when the new token is turned down too', async () => {
    honoured.clear()
    store.credentials = stored('old')
    const res = await client('old').fetch('https://api.example.com/invoices')
    expect(res.status).toBe(401)
    expect(refreshes).toHaveLength(1)
  })
})
