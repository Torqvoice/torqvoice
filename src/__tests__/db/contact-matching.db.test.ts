/**
 * Finding people on a real PostgreSQL (`npm run test:db`) when their address
 * or number was typed another way: a portal sign-in, a WhatsApp message and a
 * team invitation.
 *
 * Only a database shows these: what counts as the same address or number is
 * decided by the query, and so is who else it would let in.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const url = process.env.E2E_DATABASE_URL ?? ''
const databaseName = url.split('/').pop()?.split('?')[0]?.toLowerCase() ?? ''
if (url && !/test|e2e/.test(databaseName)) {
  throw new Error(
    `Refusing to use database "${databaseName}": its name must say test or e2e, like the rest of this suite.`
  )
}
process.env.DATABASE_URL = url
process.env.BETTER_AUTH_SECRET ??= 'a-secret-only-this-test-uses-0123456789'
process.env.NEXT_PUBLIC_APP_URL ??= 'http://localhost:3000'

const { sendTemplatedMail, sendOrgSms } = vi.hoisted(() => ({
  sendTemplatedMail: vi.fn(async () => undefined),
  sendOrgSms: vi.fn(async () => undefined),
}))
vi.mock('@/features/email/Lib/sendTemplatedMail', () => ({ sendTemplatedMail }))
vi.mock('@/lib/sms', async (original) => ({
  ...(await original<typeof import('@/lib/sms')>()),
  getOrgSmsProvider: vi.fn(async () => ({ id: 'test' })),
  sendOrgSms,
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn(() => null) }))
// Its own subject, in account-limits.test.ts; these tests reuse one number.
vi.mock('@/lib/attempt-budget', () => ({ takeAttempt: vi.fn(() => ({ refused: null })) }))
vi.mock('@/lib/account-mail', () => ({ sendAccountMail: vi.fn(async () => undefined) }))
vi.mock('@/features/portal/Lib/portalLive', () => ({ isPortalLive: vi.fn(async () => true) }))
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: () => undefined, set: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}))

const stamp = randomUUID().slice(0, 8)
const mail = (name: string) => `${name}.${stamp}@example.com`

let db: typeof import('@/lib/db')['db']
let userId = ''
let shop = ''
let otherShop = ''
let zeroShop = ''

async function workshop(name: string, countryCode: string, locale = 'en') {
  const org = await db.organization.create({ data: { name } })
  await db.appSetting.createMany({
    data: [
      ['workshop.defaultCountryCode', countryCode],
      ['workshop.locale', locale],
      ['portal.enabled', 'true'],
    ].map(([key, value]) => ({ key, value, organizationId: org.id, userId })),
  })
  return org.id
}

const customer = (organizationId: string, data: { name: string; email?: string; phone?: string }) =>
  db.customer.create({ data: { ...data, organizationId, userId } })

const portal = (orgId: string, route: string, body: unknown) =>
  [
    new Request(`http://localhost:3000/api/public/portal/${orgId}/auth/${route}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ orgId }) },
  ] as const

/** Asks for a link and presses the button in the mail; the name signed in, or null. */
async function signInByEmail(orgId: string, email: string): Promise<string | null> {
  const { POST: request } = await import('@/app/api/public/portal/[orgId]/auth/request/route')
  const { POST: verify } = await import('@/app/(public)/portal/[orgId]/auth/verify/route')
  const res = await request(...portal(orgId, 'request', { email }))
  expect(await res.json()).toEqual({ success: true })
  if (sendTemplatedMail.mock.calls.length === 0) return null

  const link = await db.customerMagicLink.findFirstOrThrow({
    where: { organizationId: orgId },
    orderBy: { createdAt: 'desc' },
  })
  await verify(
    new Request(`http://localhost:3000/portal/${orgId}/auth/verify`, {
      method: 'POST',
      headers: { cookie: `customer-signin=${link.token}` },
      body: new URLSearchParams({ link: link.id }),
    }),
    { params: Promise.resolve({ orgId }) }
  )
  return signedIn(orgId)
}

/** Asks for a code and types it; the name signed in, or null. */
async function signInBySms(orgId: string, phone: string): Promise<string | null> {
  const { POST: request } = await import('@/app/api/public/portal/[orgId]/auth/sms-request/route')
  const { POST: verify } = await import('@/app/api/public/portal/[orgId]/auth/sms-verify/route')
  const res = await request(...portal(orgId, 'sms-request', { phone }))
  expect(await res.json()).toEqual({ success: true })
  const sent = sendOrgSms.mock.calls.at(-1) as unknown as [string, { body: string }] | undefined
  if (!sent) return null

  const code = /\d{6}/.exec(sent[1].body)?.[0]
  await verify(...portal(orgId, 'sms-verify', { phone, code }))
  return signedIn(orgId)
}

async function signedIn(orgId: string): Promise<string | null> {
  const session = await db.customerSession.findFirst({
    where: { organizationId: orgId },
    orderBy: { createdAt: 'desc' },
    include: { customer: true },
  })
  return session?.customer.name ?? null
}

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  const user = await db.user.create({ data: { name: 'Owner', email: mail('owner') } })
  userId = user.id
  shop = await workshop(`Shop ${stamp}`, '+47', 'nb')
  otherShop = await workshop(`Other ${stamp}`, '+1')
  zeroShop = await workshop(`Zero ${stamp}`, '+225')
})

beforeEach(async () => {
  vi.clearAllMocks()
  await db.customer.deleteMany({ where: { organizationId: { in: [shop, otherShop, zeroShop] } } })
})

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: [shop, otherShop, zeroShop] } } })
  await db.user.deleteMany({ where: { email: { contains: stamp } } })
  await db.$disconnect()
})

describe('signing in to the portal by email', () => {
  it('finds a customer saved with capitals', async () => {
    await customer(shop, { name: 'Kari', email: `Kari.${stamp}@Example.com` })

    expect(await signInByEmail(shop, mail('kari'))).toBe('Kari')
    expect(sendTemplatedMail).toHaveBeenCalledWith(
      shop,
      expect.objectContaining({ to: mail('kari') })
    )
  })

  it('prefers the customer saved exactly so when two differ only in case', async () => {
    await customer(shop, { name: 'Capitals', email: `Kari.${stamp}@Example.com` })
    await customer(shop, { name: 'Exact', email: mail('kari') })

    expect(await signInByEmail(shop, mail('kari'))).toBe('Exact')
  })

  it.each(['k_ri', 'k%', '%'])('does not read %s as a pattern for somebody else', async (name) => {
    await customer(shop, { name: 'Kari', email: mail('kari') })

    expect(await signInByEmail(shop, mail(name))).toBeNull()
    expect(sendTemplatedMail).not.toHaveBeenCalled()
  })

  it("does not find another workshop's customer", async () => {
    await customer(otherShop, { name: 'Kari', email: `Kari.${stamp}@Example.com` })

    expect(await signInByEmail(shop, mail('kari'))).toBeNull()
  })
})

describe('signing in to the portal by SMS', () => {
  it.each([
    ['+47 912 34 567', '+4791234567'],
    ['912 34 567', '+4791234567'],
    ['0047 91 23 45 67', '+4791234567'],
    ['+47 (0)912 34 567', '91234567'],
    ['+47 ( 0 )912 34 567', '91234567'],
    // The form puts the country code in front of what was typed.
    ['91234567', '+47091234567'],
  ])('finds a customer saved as %s', async (saved, typed) => {
    await db.customerSession.deleteMany({ where: { organizationId: shop } })
    await customer(shop, { name: 'Kari', phone: saved })

    expect(await signInBySms(shop, typed)).toBe('Kari')
    expect(sendOrgSms).toHaveBeenCalledWith(shop, expect.objectContaining({ to: '+4791234567' }))
  })

  it('finds a North American customer saved with brackets or a leading 1', async () => {
    await customer(otherShop, { name: 'Robin', phone: '1 (555) 123-4567' })

    expect(await signInBySms(otherShop, '555-123-4567')).toBe('Robin')
  })

  it.each([
    '0102030405',
    '+225 01 02 03 04 05',
  ])('sends the code to the whole number where the 0 is part of it, saved as %s', async (saved) => {
    await customer(zeroShop, { name: 'Awa', phone: saved })

    expect(await signInBySms(zeroShop, '+2250102030405')).toBe('Awa')
    expect(sendOrgSms).toHaveBeenCalledWith(
      zeroShop,
      expect.objectContaining({ to: '+2250102030405' })
    )
  })

  it('does not take a foreign number with the same digits for this one', async () => {
    // 479-123-4567 in Arkansas has the digits of +47 912 34 567 in Norway.
    await customer(otherShop, { name: 'Kari', phone: '+47 912 34 567' })

    expect(await signInBySms(otherShop, '479-123-4567')).toBeNull()
    expect(sendOrgSms).not.toHaveBeenCalled()
  })

  it("does not find another workshop's customer", async () => {
    await customer(otherShop, { name: 'Kari', phone: '+47 912 34 567' })

    expect(await signInBySms(shop, '+4791234567')).toBeNull()
  })

  it("writes the text in the workshop's language", async () => {
    await customer(shop, { name: 'Kari', phone: '+47 912 34 567' })
    await signInBySms(shop, '+4791234567')

    const [, sms] = sendOrgSms.mock.calls[0] as unknown as [string, { body: string }]
    expect(sms.body).toMatch(/^\d{6} er innloggingskoden din hos Shop /)
  })
})

describe('a WhatsApp message', () => {
  const receive = async (from: string, orgId = shop) => {
    const { recordInboundWhatsapp } = await import('@/lib/whatsapp')
    const { customer } = await recordInboundWhatsapp(orgId, 'meta', {
      from,
      to: '+4722222222',
      body: 'Is it ready?',
      providerMessageId: randomUUID(),
    } as never)
    return customer?.name ?? null
  }

  it('is filed under the customer whose number was typed with spaces', async () => {
    await customer(shop, { name: 'Kari', phone: '+47 912 34 567' })
    expect(await receive('+4791234567')).toBe('Kari')
  })

  it('is not filed under a customer abroad whose number has the same digits', async () => {
    await customer(otherShop, { name: 'Kari', phone: '+47 912 34 567' })
    expect(await receive('+14791234567', otherShop)).toBeNull()
  })
})

describe('an email conversation from a stranger', () => {
  const waiting = () =>
    db.emailMessage.create({
      data: {
        organizationId: shop,
        direction: 'inbound',
        address: mail('kari'),
        body: 'Hello',
      },
    })

  it('goes to the customer with that address, not to one that reads like a pattern', async () => {
    const { claimEmailMessagesForCustomer } = await import(
      '@/features/messaging/Lib/emailClaim.server'
    )
    await waiting()
    const other = await customer(shop, { name: 'Other', email: mail('k_ri') })
    const kari = await customer(shop, { name: 'Kari', email: `Kari.${stamp}@Example.com` })

    expect(await claimEmailMessagesForCustomer(shop, other.id, other.email)).toEqual({ claimed: 0 })
    expect(await claimEmailMessagesForCustomer(shop, kari.id, kari.email)).toEqual({ claimed: 1 })
  })
})

describe('an invitation stored with capitals', () => {
  it('still lets that person sign up while registration is closed', async () => {
    const setting = { key: 'registration.disabled' }
    const before = await db.systemSetting.findUnique({ where: setting })
    await db.systemSetting.upsert({
      where: setting,
      create: { ...setting, value: 'true' },
      update: { value: 'true' },
    })
    await db.teamInvitation.create({
      data: {
        email: `Per.${stamp}@Example.com`,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
        organizationId: shop,
        invitedById: userId,
      },
    })
    try {
      const { auth } = await import('@/lib/auth')
      const signUp = (email: string) =>
        auth.api.signUpEmail({ body: { name: 'Per', email, password: 'a-long-password-1' } })

      await expect(signUp(mail('p_r'))).rejects.toThrow()
      expect((await signUp(`Per.${stamp}@Example.com`)).user.email).toBe(mail('per'))
    } finally {
      if (before) {
        await db.systemSetting.update({ where: setting, data: { value: before.value } })
      } else {
        await db.systemSetting.delete({ where: setting })
      }
    }
  })
})
