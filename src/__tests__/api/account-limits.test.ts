// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Sign-in counts against the account being guessed at, and a code or a link
 * against whoever receives it, however many addresses the caller has. Every
 * request below comes from a new address.
 */

const authPOST = vi.hoisted(() => vi.fn())
const DEVICE = 'a'.repeat(48)

vi.mock('@/lib/auth', () => ({ auth: {} }))
vi.mock('better-auth/next-js', () => ({
  toNextJsHandler: () => ({ GET: vi.fn(), POST: authPOST }),
}))
vi.mock('@/lib/demo', () => ({ isDemoMode: false }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findFirst: vi.fn().mockResolvedValue(null) },
    userDevice: { findFirst: vi.fn() },
    organization: { findUnique: vi.fn().mockResolvedValue(null) },
    appSetting: { findMany: vi.fn(), findUnique: vi.fn().mockResolvedValue(null) },
    customerMagicLink: { create: vi.fn() },
  },
}))
vi.mock('@/lib/sms', () => ({
  normalizeOrgPhone: async (_org: string, phone: string) => `+47${phone.replace(/\D/g, '')}`,
  sendOrgSms: vi.fn(),
  getOrgSmsProvider: vi.fn().mockResolvedValue({}),
}))
vi.mock('@/lib/email', () => ({ sendOrgMail: vi.fn(), getOrgFromAddress: vi.fn() }))
vi.mock('@/lib/portal-slug', () => ({
  resolvePortalOrg: vi.fn(async () => ({ id: 'org-1', name: 'Bay Street' })),
}))
vi.mock('@/features/portal/Lib/portalLive', () => ({ isPortalLive: vi.fn(async () => true) }))
vi.mock('@/lib/customer-lookup', () => ({
  portalCustomerForEmail: vi.fn(async () => null),
  portalCustomerForPhone: vi.fn(async () => null),
}))
vi.mock('@/features/email/Lib/sendTemplatedMail', () => ({ sendTemplatedMail: vi.fn() }))
vi.mock('@/i18n/locale-from-request', () => ({ resolveCustomerLocale: vi.fn() }))
vi.mock('@/i18n/organization-translator', () => ({ organizationTranslator: vi.fn() }))

import { db } from '@/lib/db'
import { POST as authRoute } from '@/app/api/public/auth/[...all]/route'
import { POST as portalMail } from '@/app/api/public/portal/[orgId]/auth/request/route'
import { POST as portalSms } from '@/app/api/public/portal/[orgId]/auth/sms-request/route'
import { POST as techCode } from '@/app/api/v1/tech/org/[orgId]/auth/request/route'

let caller = 0
/** A request from an address nobody has used yet. */
function from(path: string, body: string, headers: Record<string, string> = {}) {
  caller++
  return new Request(`https://shop.example.com${path}`, {
    method: 'POST',
    headers: {
      'x-real-ip': `198.51.${100 + (caller >> 8)}.${caller & 255}`,
      'content-type': 'application/json',
      ...headers,
    },
    body,
  })
}

const signIn = (email: string, headers?: Record<string, string>) =>
  authRoute(
    from('/api/public/auth/sign-in/email', JSON.stringify({ email, password: 'guess' }), headers)
  )
async function statuses(times: number, send: (n: number) => Promise<Response>) {
  const seen: number[] = []
  for (let n = 0; n < times; n++) seen.push((await send(n)).status)
  return seen
}

beforeEach(() => {
  authPOST.mockImplementation(async () => new Response('{}', { status: 401 }))
  vi.mocked(db.userDevice.findFirst).mockResolvedValue(null)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([
    { key: 'portal.enabled', value: 'true' },
    { key: 'workshop.defaultCountryCode', value: '+47' },
  ] as never)
})

describe('guessing at one account', () => {
  it('stops after 20 wrong passwords from 20 addresses, however the email is written', async () => {
    const seen = await statuses(20, (n) => signIn(n % 2 ? 'Owner@Shop.test' : 'owner@shop.test'))
    expect(seen).toEqual(Array(20).fill(401))

    authPOST.mockClear()
    expect((await signIn('owner@shop.test')).status).toBe(429)
    expect(authPOST).not.toHaveBeenCalled()
    // Somebody else's account is not affected.
    expect((await signIn('other@shop.test')).status).toBe(401)
  })

  it('counts a form post like JSON, and the value better-auth would use', async () => {
    const form = (n: number) =>
      authRoute(
        from(
          '/api/public/auth/sign-in/email',
          `email=decoy-${n}%40shop.test&email=form%40shop.test&password=guess`,
          { 'content-type': 'application/x-www-form-urlencoded' }
        )
      )
    expect((await statuses(21, form)).at(-1)).toBe(429)
    expect((await signIn('form@shop.test')).status).toBe(429)
  })

  it('cannot be outrun by sending the guesses all at once', async () => {
    const answers = await Promise.all(Array.from({ length: 30 }, () => signIn('burst@shop.test')))
    expect(answers.filter((r) => r.status === 401)).toHaveLength(20)
  })

  it('does not count sign-ins that work', async () => {
    authPOST.mockImplementation(async () => new Response('{}', { status: 200 }))
    expect(await statuses(30, () => signIn('busy@shop.test'))).toEqual(Array(30).fill(200))
  })

  it('leaves the owner able to sign in on a computer they have used before', async () => {
    await statuses(21, () => signIn('kari@shop.test'))
    vi.mocked(db.userDevice.findFirst).mockResolvedValue({ id: 'device-1' } as never)
    authPOST.mockImplementation(async () => new Response('{}', { status: 200 }))

    const res = await signIn('kari@shop.test', { cookie: `torqvoice-device=${DEVICE}` })
    expect(res.status).toBe(200)
  })
})

describe('messages to one recipient', () => {
  const params = { params: Promise.resolve({ orgId: 'org-1' }) }

  it('stops password reset mails after five', async () => {
    authPOST.mockImplementation(async () => new Response('{}', { status: 200 }))
    const reset = () =>
      authRoute(
        from('/api/public/auth/request-password-reset', JSON.stringify({ email: 'a@shop.test' }))
      )
    expect(await statuses(6, reset)).toEqual([200, 200, 200, 200, 200, 429])
  })

  it('stops technician codes after five, however the number is written', async () => {
    const written = [
      '912 34 567',
      '91234567',
      '912-34-567',
      '(912) 34567',
      '912.34.567',
      '91234 567',
    ]
    const seen = await statuses(6, (n) =>
      techCode(
        from('/api/v1/tech/org/org-1/auth/request', JSON.stringify({ phone: written[n] })),
        params
      )
    )
    // Nobody here has the number, and the answer does not say so.
    expect(seen).toEqual([200, 200, 200, 200, 200, 429])
  })

  it('stops portal links and codes after five', async () => {
    const mail = () =>
      portalMail(from('/api/public/portal/org-1/auth/request', '{"email":"c@x.test"}'), params)
    const sms = () =>
      portalSms(from('/api/public/portal/org-1/auth/sms-request', '{"phone":"91234567"}'), params)
    expect(await statuses(6, mail)).toEqual([200, 200, 200, 200, 200, 429])
    expect(await statuses(6, sms)).toEqual([200, 200, 200, 200, 200, 429])
  })
})
