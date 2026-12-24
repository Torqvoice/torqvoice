import { NextResponse } from 'next/server'
import { organizationTranslator } from '@/i18n/organization-translator'
import { portalCustomerForPhone } from '@/lib/customer-lookup'
import { takeAttempt } from '@/lib/attempt-budget'
import { db } from '@/lib/db'
import { generatePortalCode, hashPortalCode } from '@/lib/portal-code'
import { rateLimit } from '@/lib/rate-limit'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { resolvePortalOrg } from '@/lib/portal-slug'
import { getOrgSmsProvider, sendOrgSms } from '@/lib/sms'
import { portalPhoneCandidates } from '@/lib/portal-phone'
import { isPortalLive } from '@/features/portal/Lib/portalLive'

export async function POST(request: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const rateLimitResponse = rateLimit(request, { limit: 5, windowMs: 60_000, anonymous: true })
  if (rateLimitResponse) return rateLimitResponse

  const { orgId: orgParam } = await params

  try {
    const body = await request.json()
    const phone = (body.phone as string)?.trim()

    if (!phone) {
      return NextResponse.json({ error: 'Phone is required' }, { status: 400 })
    }

    // Resolve slug or id to real org
    const org = await resolvePortalOrg(orgParam)

    if (!org) {
      // Don't leak org existence - return generic success
      return NextResponse.json({ success: true })
    }

    const orgId = org.id

    // Fetch the relevant org settings in one query.
    const settings = await db.appSetting.findMany({
      where: {
        organizationId: orgId,
        key: {
          in: [SETTING_KEYS.PORTAL_ENABLED, SETTING_KEYS.WORKSHOP_DEFAULT_COUNTRY_CODE],
        },
      },
      select: { key: true, value: true },
    })
    const settingMap = new Map(settings.map((s) => [s.key, s.value]))

    if (settingMap.get(SETTING_KEYS.PORTAL_ENABLED) !== 'true' || !(await isPortalLive(orgId))) {
      return NextResponse.json({ success: true })
    }

    // Check SMS is configured for this org - don't leak that it isn't
    const smsProvider = await getOrgSmsProvider(orgId)
    if (!smsProvider) {
      return NextResponse.json({ success: true })
    }

    // Normalize the phone using the workshop's default country code as a
    // fallback. Customers don't always type the country code, and existing
    // customer records may not have it stored either.
    const defaultCountryCode = settingMap.get(SETTING_KEYS.WORKSHOP_DEFAULT_COUNTRY_CODE) ?? null
    const numbers = portalPhoneCandidates(phone, defaultCountryCode)
    if (numbers.length === 0) {
      return NextResponse.json({ success: true })
    }

    // Before the lookup, so running out says nothing about who is a customer.
    const { refused } = takeAttempt('message', 'portal', orgId, numbers[0])
    if (refused) return refused

    // However the workshop typed the number: without a country code, with a
    // trunk prefix, or with spaces and brackets.
    const customer = await portalCustomerForPhone(orgId, numbers, defaultCountryCode)

    if (!customer) {
      // Don't leak customer existence
      return NextResponse.json({ success: true })
    }

    // Generate a 6-digit code
    const code = generatePortalCode()

    await db.customerSmsCode.create({
      data: {
        code: hashPortalCode(code),
        phone: customer.phone,
        organizationId: orgId,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    })

    // Send the SMS. If it fails, log but still return generic success so we
    // don't leak provider errors to the caller.
    try {
      const t = await organizationTranslator(orgId, 'portal')
      await sendOrgSms(orgId, {
        to: customer.phone,
        body: t('login.codeText', { code, workshop: org.name }),
      })
    } catch (smsError) {
      console.error('[portal-auth-sms-request] sms send failed', smsError)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[portal-auth-sms-request]', error)
    return NextResponse.json({ success: true })
  }
}
