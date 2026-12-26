import { getCachedSession, getCachedMembership } from './cached-session'
import { db } from './db'
import { sessionOrganizationScope } from './session-scope'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { typeKeyEnabledIn } from '@/features/vehicles/Lib/typeKeySetting'
import { customerReferenceEnabledIn } from '@/features/customer-reference/Lib/referenceSetting'
import { fleetNumberEnabledIn } from '@/features/vehicles/Lib/fleetNumberSetting'
import { parsePurchaseTaxPercent } from '@/features/inventory/Lib/partPricing'
import { getFeatures } from './features'
import { type EngineSizeUnit, engineSizeUnitOf } from '@/lib/engine-size'

type AuthResult =
  | { status: 'unauthenticated' }
  | { status: 'no-organization' }
  | {
      status: 'ok'
      userId: string
      organizationId: string
      /** When the active workshop signed up, for age-gated announcements. */
      organizationCreatedAt: Date | null
      role: string
      isSuperAdmin: boolean
      emailVerified: boolean
      lastSeenVersion: string | null
      updateBannerVersion: string | null
      updateBannerShownAt: Date | null
      /** When the "What's new" panel was last opened, and when the account began. */
      whatsNewSeenAt: Date | null
      userCreatedAt: Date | null
      /** The person's own keyboard shortcuts, as stored; null is every default. */
      keyboardShortcuts: unknown
      companyLogo: string | undefined
      dateFormat: string | undefined
      timeFormat: string | undefined
      timezone: string | undefined
      weekStartDay: number
      serviceType: string | undefined
      /** Whether vehicles carry the German type key (HSN/TSN). */
      typeKeyEnabled: boolean
      /** Whether work orders and quotes carry the customer's reference / PO. */
      customerReferenceEnabled: boolean
      /** The purchase tax a new part's cost starts with; null when there is none. */
      purchaseTaxPercent: number | null
      /** Whether vehicles carry a Fleet / unit number. */
      fleetNumberEnabled: boolean
      /** Whether the workshop sends e-invoices (Settings, E-invoicing). */
      eInvoicingEnabled: boolean
      /** Whether the workshop has defined custom fields for vehicles and for customers. */
      recordCustomFields: { vehicle: boolean; customer: boolean }
      /** The unit a plate lookup writes engine size in. */
      engineSizeUnit: EngineSizeUnit
      currencyCode: string | undefined
      currencyFormat: string | undefined
      organizations: { id: string; name: string; role: string }[]
    }

export async function getLayoutData(): Promise<AuthResult> {
  const session = await getCachedSession()
  if (!session?.user?.id) return { status: 'unauthenticated' }

  const [membership, user] = await Promise.all([
    getCachedMembership(session.user.id),
    db.user.findUnique({
      where: { id: session.user.id },
      select: {
        isSuperAdmin: true,
        emailVerified: true,
        lastSeenVersion: true,
        updateBannerVersion: true,
        updateBannerShownAt: true,
        whatsNewSeenAt: true,
        createdAt: true,
        keyboardShortcuts: true,
      },
    }),
  ])

  // User record deleted (e.g. admin removed the account) but session cookie still cached
  if (!user) return { status: 'unauthenticated' }

  // None of the account's platform rights on a session bound to one workshop
  // (lib/session-scope.ts).
  const isSuperAdmin = !sessionOrganizationScope(session) && user.isSuperAdmin

  if (!membership && !isSuperAdmin) return { status: 'no-organization' }

  // The plan is read alongside: the layout asks for it in this same request
  // anyway (getFeatures is cached per request), so it costs no extra query
  // and no extra wait.
  const [orgSettings, memberships, plan] = await Promise.all([
    membership
      ? db.appSetting.findMany({
          where: {
            organizationId: membership.organizationId,
            key: {
              in: [
                SETTING_KEYS.COMPANY_LOGO,
                SETTING_KEYS.DATE_FORMAT,
                SETTING_KEYS.TIME_FORMAT,
                SETTING_KEYS.TIMEZONE,
                SETTING_KEYS.WORKBOARD_WEEK_START_DAY,
                SETTING_KEYS.SERVICE_TYPE,
                SETTING_KEYS.VEHICLE_TYPE_KEY_ENABLED,
                SETTING_KEYS.CUSTOMER_REFERENCE_ENABLED,
                SETTING_KEYS.PARTS_PURCHASE_TAX_PERCENT,
                SETTING_KEYS.VEHICLE_FLEET_NUMBER_ENABLED,
                SETTING_KEYS.EINVOICE_ENABLED,
                SETTING_KEYS.ENGINE_SIZE_UNIT,
                SETTING_KEYS.CURRENCY_CODE,
                SETTING_KEYS.CURRENCY_FORMAT,
              ],
            },
          },
          select: { key: true, value: true },
        })
      : null,
    db.organizationMember.findMany({
      where: { userId: session.user.id },
      select: {
        role: true,
        organization: { select: { id: true, name: true, createdAt: true } },
      },
    }),
    membership ? getFeatures(membership.organizationId) : null,
  ])

  const orgMap = new Map(orgSettings?.map((s) => [s.key, s.value]) ?? [])
  // The plan is only asked about by a workshop that turned the field on.
  const customerReferenceEnabled =
    membership && orgMap.get(SETTING_KEYS.CUSTOMER_REFERENCE_ENABLED) === 'true'
      ? customerReferenceEnabledIn(Object.fromEntries(orgMap), plan ?? { customFields: false })
      : false
  // Which of its vehicles and customers carry custom fields: none for a
  // workshop that has defined none, or whose plan has no custom fields. Only
  // a plan with custom fields asks at all, and the answer is at most two
  // rows off the workshop's own index.
  const recordKinds =
    membership && plan?.customFields
      ? await db.customFieldDefinition.findMany({
          where: {
            organizationId: membership.organizationId,
            isActive: true,
            entityType: { in: ['vehicle', 'customer'] },
          },
          select: { entityType: true },
          distinct: ['entityType'],
        })
      : []
  const recordCustomFields = {
    vehicle: recordKinds.some((row) => row.entityType === 'vehicle'),
    customer: recordKinds.some((row) => row.entityType === 'customer'),
  }
  const fleetNumberEnabled =
    membership && orgMap.get(SETTING_KEYS.VEHICLE_FLEET_NUMBER_ENABLED) === 'true'
      ? fleetNumberEnabledIn(Object.fromEntries(orgMap), plan ?? { customFields: false })
      : false

  return {
    status: 'ok',
    userId: session.user.id,
    organizationId: membership?.organizationId ?? '',
    organizationCreatedAt:
      memberships.find((m) => m.organization.id === membership?.organizationId)?.organization
        .createdAt ?? null,
    role: isSuperAdmin ? 'super_admin' : (membership?.role ?? 'member'),
    isSuperAdmin,
    emailVerified: user?.emailVerified ?? false,
    lastSeenVersion: user?.lastSeenVersion ?? null,
    updateBannerVersion: user?.updateBannerVersion ?? null,
    updateBannerShownAt: user?.updateBannerShownAt ?? null,
    whatsNewSeenAt: user?.whatsNewSeenAt ?? null,
    userCreatedAt: user?.createdAt ?? null,
    keyboardShortcuts: user?.keyboardShortcuts ?? null,
    companyLogo: orgMap.get(SETTING_KEYS.COMPANY_LOGO) || undefined,
    dateFormat: orgMap.get(SETTING_KEYS.DATE_FORMAT) || undefined,
    timeFormat: orgMap.get(SETTING_KEYS.TIME_FORMAT) || undefined,
    timezone: orgMap.get(SETTING_KEYS.TIMEZONE) || undefined,
    weekStartDay: parseInt(orgMap.get(SETTING_KEYS.WORKBOARD_WEEK_START_DAY) || '1', 10),
    serviceType: orgMap.get(SETTING_KEYS.SERVICE_TYPE) || undefined,
    typeKeyEnabled: typeKeyEnabledIn(Object.fromEntries(orgMap)),
    customerReferenceEnabled,
    purchaseTaxPercent: parsePurchaseTaxPercent(
      orgMap.get(SETTING_KEYS.PARTS_PURCHASE_TAX_PERCENT)
    ),
    fleetNumberEnabled,
    eInvoicingEnabled: orgMap.get(SETTING_KEYS.EINVOICE_ENABLED) === 'true',
    recordCustomFields,
    engineSizeUnit: engineSizeUnitOf(orgMap.get(SETTING_KEYS.ENGINE_SIZE_UNIT)),
    currencyCode: orgMap.get(SETTING_KEYS.CURRENCY_CODE) || undefined,
    currencyFormat: orgMap.get(SETTING_KEYS.CURRENCY_FORMAT) || undefined,
    organizations: memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      role: m.role,
    })),
  }
}
