import { redirect } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { connectorName } from '@/features/integrations/Lib/display-name'
import { NoAccess } from './no-access'
import { AppSidebar } from '@/components/app-sidebar'
import { FeatureHintProvider } from '@/components/feature-hint'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { cookies } from 'next/headers'
import { SearchCommand } from '@/features/search/Components/SearchCommand'
import { NotificationInitializer } from '@/features/notifications/Components/NotificationInitializer'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { getLayoutData } from '@/lib/get-layout-data'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { mileageReachedReminderIds } from '@/features/vehicles/Lib/mileageReminders.server'
import { announcementsToShow, parseHintIds } from '@/features/settings/Lib/featureHints'
import { getFeatures, isCloudMode } from '@/lib/features'
import { WhiteLabelCtaProvider } from '@/components/white-label-cta-context'
import { DateSettingsProvider } from '@/components/date-settings-context'
import { UpdateBanner } from '@/components/update-banner'
import { BroadcastLive } from '@/components/broadcast-live'
import { CurrencySettingsProvider } from '@/components/currency-settings-context'
import { getCachedMembership } from '@/lib/cached-session'
import { hasPermission, PermissionAction, PermissionSubject } from '@/lib/permissions'
import { ConnectionWatcher } from '@/components/connection-watcher'
import { OnlineTracker } from '@/components/online-tracker'
import { UpdateWatcher } from '@/components/update-watcher'
import { buildVersion } from '@/lib/build-version.server'
import { redirectToSignIn } from '@/lib/sign-in-redirect.server'
import { InstallBanner } from '@/components/pwa-install-prompt'
import { getAppBranding } from '@/lib/branding'
import { MobileBottomNav } from '@/components/mobile-bottom-nav'
import { PurchaseTaxProvider } from '@/components/purchase-tax-context'
import { SupportBubble } from '@/features/support/Components/SupportBubble'
import { isSupportEnabled } from '@/lib/support'
import { ServiceTypeProvider } from '@/components/service-type-context'
import { TypeKeyProvider } from '@/components/type-key-context'
import { CustomerReferenceProvider } from '@/components/customer-reference-context'
import { FleetNumberProvider } from '@/components/fleet-number-context'
import { EInvoicingProvider } from '@/components/einvoicing-context'
import { RecordCustomFieldsProvider } from '@/components/record-custom-fields-context'
import { EngineSizeUnitProvider } from '@/components/engine-size-context'
import { LicenseExpiryProvider } from '@/components/license-expiry-context'
import {
  LICENSE_TOKEN_MAX_AGE_DAYS,
  LICENSE_TOKEN_WARN_AGE_DAYS,
  verifyLicenseToken,
} from '@/lib/license/token'
import { db } from '@/lib/db'
import { isDemoMode } from '@/lib/demo'
import { isTireHotelEnabled } from '@/features/tire-hotel/Lib/tireHotelSettings'
import { findLookupConnection } from '@/features/integrations/Lib/vehicle-lookup'
import { faultCodesConnected } from '@/features/fault-codes/Lib/service.server'
import { includedAiForLayout, isAiConfigured } from '@/features/integrations/Lib/ai'
import { getIncludedAiStatus } from '@/features/ai/Actions/getIncludedAiStatus'
import { IncludedAiProvider } from '@/features/ai/Components/IncludedAi'
import { WORKSHOP_CHAT_ENABLED } from '@/features/ai/constants'
import { getManifest, listManifests } from '@/integrations/registry'
import { isCloudLinked } from '@/lib/torqvoice-com-link'
import { getSidebarPlan } from '@/features/subscription/Lib/sidebarPlan.server'
import { PlateLookupProvider } from '@/components/plate-lookup-context'
import { PlateLookupCommand } from '@/features/vehicles/Components/PlateLookupCommand'
import { BookingAccessProvider } from '@/components/booking-launcher'
import { BookingHost } from '@/features/calendar/Components/BookingHost'
import { OPEN_SERVICE_STATUSES } from '@/lib/service-record'
import { countUnreadMessages } from '@/features/messaging/Lib/unreadCount'
import { addZonedDays, safeTimeZone, startOfZonedDay } from '@/lib/timezone'
import { technicianIdsForUser } from '@/features/time-tracking/Lib/timeEntries'
import { TimeClockProvider } from '@/features/time-tracking/Components/TimeClockProvider'
import { RealtimeProvider } from '@/features/realtime/RealtimeProvider'
import { SaveShortcutListener } from '@/components/save-shortcut-listener'
import { ShortcutsProvider } from '@/features/shortcuts/Components/ShortcutsProvider'
import { SidebarShortcut } from '@/features/shortcuts/Components/SidebarShortcut'
import { AnalyticsIdentity } from '@/components/analytics-identity'
import { WhatsNewProvider } from '@/features/whats-new/Components/WhatsNewProvider'
import { getWhatsNewFeed } from '@/features/whats-new/Lib/feed.server'
import { WHATS_NEW_PAGE_SIZE } from '@/features/whats-new/Lib/paging'
import { selectEntries, unreadIds } from '@/features/whats-new/Lib/select'
import { isWhatsNewTabHidden, WHATS_NEW_TAB_COOKIE } from '@/features/whats-new/Lib/tabPreference'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const data = await getLayoutData()
  // Render the sidebar in its saved state from the first paint: without this
  // the server always renders it expanded, and collapsed-sidebar users get a
  // ~300px layout shift after hydration (which also mismeasured the
  // dashboard grid).
  const sidebarOpen = (await cookies()).get('sidebar_state')?.value !== 'false'

  if (data.status === 'unauthenticated') return redirectToSignIn()
  if (data.status === 'no-organization') redirect('/onboarding')

  // Check email verification requirement (super admins bypass this)
  if (!data.isSuperAdmin && !data.emailVerified) {
    const verificationSetting = await db.systemSetting.findUnique({
      where: { key: 'email.verificationRequired' },
      select: { value: true },
    })
    if (verificationSetting?.value === 'true') {
      redirect('/auth/verify-email')
    }
  }

  const features = await getFeatures(data.organizationId)
  const appBranding = await getAppBranding()
  const showWhiteLabelCta = !isCloudMode() && !features.brandingRemoved && !isDemoMode
  // Cloud only, and off until a platform admin turns it on. Resolved here so
  // the widget's code never reaches a self-hosted install's page.
  const supportEnabled = await isSupportEnabled()

  // Tire hotel is opt-in, so the nav entry only exists once a workshop has
  // switched the module on.
  const tireHotelEnabled = await isTireHotelEnabled(data.organizationId)

  // The assistant link appears only when a provider is connected and the
  // plan includes AI, the same rule as every AI button in the app.
  const aiEnabled =
    WORKSHOP_CHAT_ENABLED &&
    features.ai &&
    (await isAiConfigured(data.organizationId).catch(() => false))

  // Every place that uses the AI in the plan says what is sent where.
  const includedAi = await includedAiForLayout(data.organizationId)

  // Read here so the first paint already knows, and a hint that was dismissed
  // months ago never flashes up before the client can suppress it.
  const hintRows = await db.appSetting.findMany({
    where: {
      organizationId: data.organizationId,
      key: { in: [SETTING_KEYS.FEATURE_HINTS_SEEN, SETTING_KEYS.FEATURE_HINTS_PENDING] },
    },
    select: { key: true, value: true },
  })
  const hintValues = new Map(hintRows.map((row) => [row.key, row.value]))
  const seenHints = parseHintIds(hintValues.get(SETTING_KEYS.FEATURE_HINTS_SEEN))
  const pendingHints = parseHintIds(hintValues.get(SETTING_KEYS.FEATURE_HINTS_PENDING))

  // Determine which subjects the user can access (for sidebar visibility)
  const isOwnerOrAdmin =
    data.role === 'owner' || data.role === 'admin' || data.role === 'super_admin'
  const allSubjects = Object.values(PermissionSubject)
  let visibleSubjects: string[] = allSubjects

  /**
   * Whether this account can reach anything at all.
   *
   * Kept separate from what the sidebar shows, because the two answer
   * different questions and conflating them is what made a roleless account
   * look like a broken product: the nav offered every screen and every screen
   * refused, one at a time.
   */
  let hasAnyAccess = true
  /** Whether the plate lookup may offer to add a vehicle it did not find. */
  let canCreateVehicles = true
  /** Whether a vehicle found or added anywhere may be booked in from there. */
  let canBook = true
  /** Whether a booking may offer to add the customer it is for. */
  let canAddCustomer = true
  /** Whether settings can be changed, which the setup checklist command does. */
  let canEditSettings = true

  if (!isOwnerOrAdmin) {
    const membership = await getCachedMembership(data.userId)
    if (!membership?.roleId) {
      /**
       * A member with no role at all.
       *
       * `withAuth` refuses every permissioned action for these accounts, so
       * offering the whole application would be the sidebar of refusals this
       * screen was built to replace — and the team page already promises the
       * opposite in as many words: "Without a role, this member cannot do
       * anything." An invitation may still be sent without a role, so this
       * account can be created at any time.
       *
       * On an install that already holds one, that person now lands here
       * instead of on a broken-looking app, and an owner or an admin gives
       * them a role. That is the same end state the action layer arrived at.
       */
      visibleSubjects = []
      canCreateVehicles = false
      canBook = false
      canAddCustomer = false
      hasAnyAccess = false
      canEditSettings = false
    } else {
      const userPermissions = membership?.customRole?.permissions ?? []
      canEditSettings = hasPermission(userPermissions, {
        action: PermissionAction.UPDATE,
        subject: PermissionSubject.SETTINGS,
      })
      visibleSubjects = allSubjects.filter((subject) =>
        hasPermission(userPermissions, {
          action: PermissionAction.READ,
          subject: subject as PermissionSubject,
        })
      )
      canCreateVehicles = hasPermission(userPermissions, {
        action: PermissionAction.CREATE,
        subject: PermissionSubject.VEHICLES,
      })
      canBook = hasPermission(userPermissions, {
        action: PermissionAction.CREATE,
        subject: PermissionSubject.SERVICES,
      })
      canAddCustomer = hasPermission(userPermissions, {
        action: PermissionAction.CREATE,
        subject: PermissionSubject.CUSTOMERS,
      })
      // A role that grants nothing readable. Every page behind the nav would
      // answer "Your role does not allow this", so say it once instead.
      hasAnyAccess = visibleSubjects.length > 0
    }
  }

  if (!hasAnyAccess) {
    const org = data.organizations.find((o) => o.id === data.organizationId)
    return <NoAccess organizationName={org?.name ?? ''} />
  }

  // The highlights written on torqvoice.com, narrowed to what this person can
  // actually open. Torqvoice Cloud only: a self-hosted install is the
  // workshop's own, and news from us has no place appearing inside it.
  const appVersion = process.env.APP_VERSION || 'development'
  const releaseNotesUrl =
    process.env.RELEASE_NOTES_URL || 'https://github.com/Torqvoice/torqvoice/releases'
  const whatsNewHidden = !isCloudMode()
  const whatsNewEntries = whatsNewHidden
    ? []
    : selectEntries(await getWhatsNewFeed(await getLocale()), {
        appVersion,
        cloud: isCloudMode(),
        visibleSubjects,
      })
  const whatsNewTabHidden = isWhatsNewTabHidden((await cookies()).get(WHATS_NEW_TAB_COOKIE)?.value)
  const whatsNewUnread = unreadIds(whatsNewEntries, {
    seenAt: data.whatsNewSeenAt,
    accountCreatedAt: data.userCreatedAt,
  })

  // Live work for the sidebar pills. Each is a count of things still in hand,
  // never a running total, so the numbers stay small enough to mean
  // something. Only the screens this role can see are counted at all.
  const timeZone = safeTimeZone(data.timezone)
  const endOfToday = startOfZonedDay(addZonedDays(new Date(), 1, timeZone), timeZone)
  const [openWorkOrders, activeInspections, dueReminders, unreadMessages] = await Promise.all([
    visibleSubjects.includes(PermissionSubject.WORK_ORDERS)
      ? db.serviceRecord.count({
          where: {
            organizationId: data.organizationId,
            status: { in: [...OPEN_SERVICE_STATUSES] },
          },
        })
      : 0,
    visibleSubjects.includes(PermissionSubject.INSPECTIONS)
      ? db.inspection.count({
          where: { organizationId: data.organizationId, status: 'in_progress' },
        })
      : 0,
    visibleSubjects.includes(PermissionSubject.VEHICLES)
      ? mileageReachedReminderIds({ organizationId: data.organizationId }).then((reached) =>
          db.reminder.count({
            where: {
              organizationId: data.organizationId,
              isCompleted: false,
              OR: [{ dueDate: { lt: endOfToday } }, { id: { in: reached } }],
            },
          })
        )
      : 0,
    visibleSubjects.includes(PermissionSubject.CUSTOMERS)
      ? countUnreadMessages(data.organizationId)
      : 0,
  ])
  const sidebarCounts = {
    workOrders: openWorkOrders,
    inspections: activeInspections,
    reminders: dueReminders,
    messages: unreadMessages,
  }

  // Product announcements join the same queue as the hints a setting flip
  // raises, so only ever one card shows. They are worked out per request
  // rather than stored, because who may be told depends on the account
  // reading the page, not on anything written when the feature shipped.
  const announcements = announcementsToShow({
    organizationCreatedAt: data.organizationCreatedAt,
    visibleSubjects: isOwnerOrAdmin ? undefined : visibleSubjects,
    features,
    seen: seenHints,
  })

  // Whether this account can clock in from the browser: only when somebody
  // has linked it to a technician row. Resolved here so the header pill and
  // the work order buttons know on first paint.
  const technicianIds = await technicianIdsForUser(data.organizationId, data.userId)

  // The header offers a plate lookup once a vehicle registry is connected.
  // Resolved here so the first paint knows, rather than a button appearing a
  // beat after the page does. Registries answer for road vehicles, so a marine
  // workshop is never offered one: the header button, the palette and its
  // shortcut all read this one flag.
  const lookupConnection =
    data.serviceType !== 'marine' &&
    features.integrations &&
    visibleSubjects.includes(PermissionSubject.VEHICLES)
      ? await findLookupConnection(data.organizationId)
      : null
  const plateLookupAvailable = lookupConnection !== null

  // The palette's fault code groups and the fault code page, once the code
  // service is connected. Off on a self-hosted install, where it does not exist.
  const faultCodesEnabled =
    visibleSubjects.includes(PermissionSubject.VEHICLES) &&
    (await faultCodesConnected(data.organizationId))

  // What the search palette can reach without asking the server: which
  // settings pages exist on this install, and the connectors the catalog
  // offers, trimmed to a name and a logo.
  const cloudLinked = await isCloudLinked()
  // The plan row at the foot of the sidebar: cloud only, free or demo, and
  // only for someone who can buy.
  const sidebarPlan = cloudLinked ? await getSidebarPlan() : null
  const ti = await getTranslations('integrations')
  const ta = await getTranslations('common.a11y')
  const searchConnectors = listManifests().map((m) => ({
    id: m.id,
    name: connectorName(ti, m),
    category: m.category,
    logo: m.logo,
  }))
  const plateLookupManifest = lookupConnection ? getManifest(lookupConnection.connectorId) : null
  const plateLookupRegistry = plateLookupManifest ? connectorName(ti, plateLookupManifest) : null

  // Licence notices for admins and owners. Both clocks come off the signed
  // token: the term itself, and how long since torqvoice.com last confirmed
  // it. An install with a key but nothing verifiable is told so, too.
  let daysUntilExpiry: number | null = null
  let unverifiedDaysLeft: number | null = null
  let licenseExpiryDismissed = false
  if (isOwnerOrAdmin && !isCloudMode()) {
    const licenceSettings = await db.appSetting.findMany({
      where: {
        organizationId: data.organizationId,
        key: {
          in: ['license.token', 'license.key', 'license.expiryDismissed', 'invoice.orgNumber'],
        },
      },
      select: { key: true, value: true },
    })
    const licenceMap = new Map(licenceSettings.map((s) => [s.key, s.value]))
    licenseExpiryDismissed = licenceMap.get('license.expiryDismissed') === 'true'
    const verification = verifyLicenseToken(licenceMap.get('license.token'), data.organizationId, {
      registrationNumber: licenceMap.get('invoice.orgNumber'),
    })
    // A perpetual licence has no term and no refresh, so neither notice
    // applies to it. A registration number mismatch is explained on the
    // License page, where the number can be compared and fixed.
    if (verification.kind !== 'perpetual') {
      if (verification.status === 'valid') {
        daysUntilExpiry = verification.daysUntilExpiry
        if (verification.ageDays !== null && verification.ageDays >= LICENSE_TOKEN_WARN_AGE_DAYS) {
          unverifiedDaysLeft = Math.max(0, LICENSE_TOKEN_MAX_AGE_DAYS - verification.ageDays)
        }
      } else if (verification.status === 'stale') {
        unverifiedDaysLeft = 0
      } else if (verification.status === 'expired') {
        daysUntilExpiry = verification.daysUntilExpiry
      }
    }
  }

  const page = (
    <ServiceTypeProvider serviceType={data.serviceType}>
      <TypeKeyProvider enabled={data.typeKeyEnabled}>
        <EngineSizeUnitProvider unit={data.engineSizeUnit}>
          <LicenseExpiryProvider
            daysUntilExpiry={daysUntilExpiry}
            unverifiedDaysLeft={unverifiedDaysLeft}
            dismissed={licenseExpiryDismissed}
          >
            <WhiteLabelCtaProvider show={showWhiteLabelCta}>
              <WhatsNewProvider
                // The first page only; the panel asks for older ones as it is scrolled.
                entries={whatsNewEntries.slice(0, WHATS_NEW_PAGE_SIZE)}
                hasMore={whatsNewEntries.length > WHATS_NEW_PAGE_SIZE}
                unreadIds={whatsNewUnread}
                initialTabHidden={whatsNewTabHidden}
                timeZone={safeTimeZone(data.timezone)}
                appVersion={appVersion}
                releaseNotesUrl={releaseNotesUrl}
                feedback={isDemoMode ? null : isCloudMode() ? 'identified' : 'anonymous'}
              >
                {/* One listener for every keyboard shortcut, with this person's
                    own keys. Told what the search palette is told, so a page
                    their role cannot open has no shortcut either. */}
                <ShortcutsProvider
                  initialPrefs={data.keyboardShortcuts}
                  plateLookupAvailable={plateLookupAvailable}
                  bookingAvailable={canBook}
                  commands={{
                    visibleSubjects,
                    features,
                    tireHotelEnabled,
                    aiEnabled,
                    isAdminOrOwner: isOwnerOrAdmin,
                    faultCodesEnabled,
                  }}
                >
                  {/* Accent line along the very top of the viewport — the card hairline at
        page scale: primary on the left, gone by the far edge. Marks where the
        app begins against the browser chrome. */}
                  <div
                    aria-hidden
                    className="pointer-events-none fixed inset-x-0 top-0 z-50 h-px bg-linear-to-r from-primary via-primary/35 to-transparent"
                  />
                  {/* For somebody on a keyboard: the first Tab offers a way past
                    the sidebar's twenty links. Invisible until it has focus. */}
                  <a
                    href="#main-content"
                    className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md focus:outline-2 focus:outline-offset-2 focus:outline-foreground"
                  >
                    {ta('skipToContent')}
                  </a>
                  {/* Watches for a notice posted while this page is already open. Here
              rather than beside the banner because the socket authenticates on
              the session cookie, which the sign-in page does not have. */}
                  <BroadcastLive />
                  {/* The demo banner already occupies the header, and demo image tags
        (demo-abc1234) are not versions a visitor should be notified about. */}
                  {!isDemoMode && (
                    <UpdateBanner
                      currentVersion={appVersion}
                      lastSeenVersion={data.lastSeenVersion}
                      shownVersion={data.updateBannerVersion}
                      shownAt={data.updateBannerShownAt?.toISOString() ?? null}
                      releaseNotesUrl={releaseNotesUrl}
                    />
                  )}
                  <SidebarProvider
                    defaultOpen={sidebarOpen}
                    style={
                      {
                        // Full width on a computer. An upright tablet gets a
                        // narrower menu, words and all, so the page beside it
                        // keeps two thirds of the screen.
                        '--sidebar-width': 'clamp(14.5rem, 28vw, 19rem)',
                      } as React.CSSProperties
                    }
                  >
                    <DateSettingsProvider
                      dateFormat={data.dateFormat}
                      timeFormat={data.timeFormat}
                      timezone={data.timezone}
                      weekStartDay={data.weekStartDay}
                    >
                      <CurrencySettingsProvider
                        currencyCode={data.currencyCode}
                        currencyFormat={data.currencyFormat}
                      >
                        <ConfirmProvider>
                          <BookingAccessProvider value={{ canBook, canAddCustomer }}>
                            <PlateLookupProvider
                              value={{
                                available: plateLookupAvailable,
                                canCreate: canCreateVehicles,
                                registryName: plateLookupRegistry,
                              }}
                            >
                              <FeatureHintProvider
                                initialSeen={seenHints}
                                pending={[...pendingHints, ...announcements]}
                              >
                                {/* One socket for the whole app: record changes, who
                          else is on a record, and the older workshop-wide
                          channels the remaining pages still read. */}
                                <RealtimeProvider>
                                  <TimeClockProvider technicianIds={technicianIds}>
                                    <SaveShortcutListener />
                                    <SidebarShortcut />
                                    <AnalyticsIdentity
                                      userId={data.userId}
                                      organizationId={data.organizationId}
                                    />
                                    <AppSidebar
                                      companyLogo={data.companyLogo}
                                      organizations={data.organizations}
                                      activeOrgId={data.organizationId}
                                      isSuperAdmin={data.isSuperAdmin}
                                      features={features}
                                      tireHotelEnabled={tireHotelEnabled}
                                      aiEnabled={aiEnabled}
                                      faultCodesEnabled={faultCodesEnabled}
                                      visibleSubjects={visibleSubjects}
                                      announcement={announcements[0] ?? null}
                                      isAdminOrOwner={isOwnerOrAdmin}
                                      counts={sidebarCounts}
                                      isTechnician={technicianIds.length > 0}
                                      supportEnabled={supportEnabled}
                                      plan={sidebarPlan}
                                    />
                                    <SidebarInset
                                      id="main-content"
                                      tabIndex={-1}
                                      className="outline-none"
                                    >
                                      {/* A flex column with a real height, so the `flex-1` every
                          page already writes on its wrapper actually resolves.
                          Without it a page that wants to fill the window (the
                          work board's week timeline) stopped at its content and
                          left the rest of the screen blank. */}
                                      <div className="flex min-h-0 flex-1 flex-col pb-14 md:pb-0">
                                        {children}
                                      </div>
                                    </SidebarInset>
                                    <SearchCommand
                                      visibleSubjects={visibleSubjects}
                                      features={features}
                                      tireHotelEnabled={tireHotelEnabled}
                                      aiEnabled={aiEnabled}
                                      isAdminOrOwner={isOwnerOrAdmin}
                                      canEditSettings={canEditSettings}
                                      isCloud={cloudLinked}
                                      supportEnabled={supportEnabled}
                                      isMarine={data.serviceType === 'marine'}
                                      connectors={searchConnectors}
                                      faultCodesEnabled={faultCodesEnabled}
                                    />
                                    <PlateLookupCommand />
                                    <BookingHost />
                                    {isOwnerOrAdmin && <NotificationInitializer />}
                                    <OnlineTracker />
                                    <ConnectionWatcher />
                                    <UpdateWatcher version={buildVersion()} />
                                    <InstallBanner
                                      appName={appBranding.name}
                                      iconUrl={appBranding.iconUrl}
                                    />
                                  </TimeClockProvider>
                                </RealtimeProvider>
                              </FeatureHintProvider>
                            </PlateLookupProvider>
                          </BookingAccessProvider>
                        </ConfirmProvider>
                      </CurrencySettingsProvider>
                    </DateSettingsProvider>
                  </SidebarProvider>
                  <MobileBottomNav
                    isSuperAdmin={data.isSuperAdmin}
                    tireHotelEnabled={tireHotelEnabled}
                    supportEnabled={supportEnabled}
                    visibleSubjects={visibleSubjects}
                    features={features}
                    aiEnabled={aiEnabled}
                    faultCodesEnabled={faultCodesEnabled}
                    isTechnician={technicianIds.length > 0}
                  />
                  {supportEnabled && <SupportBubble userId={data.userId} />}
                </ShortcutsProvider>
              </WhatsNewProvider>
            </WhiteLabelCtaProvider>
          </LicenseExpiryProvider>
        </EngineSizeUnitProvider>
      </TypeKeyProvider>
    </ServiceTypeProvider>
  )

  // Around the whole page rather than nested in it: every screen under this
  // layout asks whether the workshop uses the Reference / PO field.
  return (
    <CustomerReferenceProvider enabled={data.customerReferenceEnabled}>
      <FleetNumberProvider enabled={data.fleetNumberEnabled}>
        <EInvoicingProvider enabled={data.eInvoicingEnabled}>
          <RecordCustomFieldsProvider value={data.recordCustomFields}>
            <IncludedAiProvider
              workshop={data.organizationId}
              possible={includedAi.possible}
              included={includedAi.included}
              status={getIncludedAiStatus}
            >
              <PurchaseTaxProvider rate={data.purchaseTaxPercent}>{page}</PurchaseTaxProvider>
            </IncludedAiProvider>
          </RecordCustomFieldsProvider>
        </EInvoicingProvider>
      </FleetNumberProvider>
    </CustomerReferenceProvider>
  )
}
