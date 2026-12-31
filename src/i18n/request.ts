import { getRequestConfig } from 'next-intl/server'
import { cookies, headers } from 'next/headers'
import { type Locale, defaultLocale, locales } from './config'
import {
  bookingLinkOrg,
  extractCustomerOrgParam,
  getBestLocaleFromHeader,
  resolveCustomerLocale,
} from './locale-from-request'
import { resolvePortalOrg } from '@/lib/portal-slug'
import { savedUserLocale } from './user-locale'
import { requestPathname } from '@/lib/request-path'

export default getRequestConfig(async ({ locale: asked }) => {
  const headerStore = await headers()
  const acceptLanguage = headerStore.get('accept-language')
  const pathname = requestPathname(headerStore)

  let locale: Locale

  // Customer-facing routes (share/*, portal/* and b/*) apply the workshop's
  // forced locale when enabled, otherwise fall back to the customer's
  // Accept-Language — never the viewer's cookie (which may belong to
  // a team member testing the page).
  const customerOrgParam = extractCustomerOrgParam(pathname)
  const bookingOrgId = asked || customerOrgParam ? null : await bookingLinkOrg(pathname)
  if (locales.includes(asked as Locale)) {
    // `getTranslations({ locale })`: text for somebody other than the reader,
    // such as a message to a customer, which is in the workshop's language.
    locale = asked as Locale
  } else if (customerOrgParam) {
    const org = await resolvePortalOrg(customerOrgParam)
    const orgId = org?.id ?? customerOrgParam
    locale = await resolveCustomerLocale(orgId, acceptLanguage)
  } else if (bookingOrgId) {
    locale = await resolveCustomerLocale(bookingOrgId, acceptLanguage)
  } else {
    // The language saved on the signed-in person's account first, so two
    // people sharing a computer each read their own; then this browser's.
    const cookieStore = await cookies()
    const cookieLocale = cookieStore.get('locale')?.value
    const accountLocale = await savedUserLocale()
    if (accountLocale) {
      locale = accountLocale
    } else if (locales.includes(cookieLocale as Locale)) {
      locale = cookieLocale as Locale
    } else {
      locale = getBestLocaleFromHeader(acceptLanguage) ?? defaultLocale
    }
  }

  const common = (await import(`../../messages/${locale}/common.json`)).default
  const auth = (await import(`../../messages/${locale}/auth.json`)).default
  const dashboard = (await import(`../../messages/${locale}/dashboard.json`)).default
  const navigation = (await import(`../../messages/${locale}/navigation.json`)).default
  const customers = (await import(`../../messages/${locale}/customers.json`)).default
  const documentLock = (await import(`../../messages/${locale}/documentLock.json`)).default
  const messages = (await import(`../../messages/${locale}/messages.json`)).default
  const vehicles = (await import(`../../messages/${locale}/vehicles.json`)).default
  const workOrders = (await import(`../../messages/${locale}/workOrders.json`)).default
  const workBoard = (await import(`../../messages/${locale}/workBoard.json`)).default
  const service = (await import(`../../messages/${locale}/service.json`)).default
  const share = (await import(`../../messages/${locale}/share.json`)).default
  const pdf = (await import(`../../messages/${locale}/pdf.json`)).default
  const portal = (await import(`../../messages/${locale}/portal.json`)).default
  const calendar = (await import(`../../messages/${locale}/calendar.json`)).default
  const scheduledMessages = (await import(`../../messages/${locale}/scheduledMessages.json`))
    .default
  const inventory = (await import(`../../messages/${locale}/inventory.json`)).default
  const reports = (await import(`../../messages/${locale}/reports.json`)).default
  const settings = (await import(`../../messages/${locale}/settings.json`)).default
  const admin = (await import(`../../messages/${locale}/admin.json`)).default
  const notifications = (await import(`../../messages/${locale}/notifications.json`)).default
  const quotes = (await import(`../../messages/${locale}/quotes.json`)).default
  const billing = (await import(`../../messages/${locale}/billing.json`)).default
  const reminders = (await import(`../../messages/${locale}/reminders.json`)).default
  const audit = (await import(`../../messages/${locale}/audit.json`)).default
  const aiChat = (await import(`../../messages/${locale}/aiChat.json`)).default
  const laborPresets = (await import(`../../messages/${locale}/laborPresets.json`)).default
  const telegram = (await import(`../../messages/${locale}/telegram.json`)).default
  const whatsapp = (await import(`../../messages/${locale}/whatsapp.json`)).default
  const messaging = (await import(`../../messages/${locale}/messaging.json`)).default
  const telegramMessages = (await import(`../../messages/${locale}/telegramMessages.json`)).default
  const statusReport = (await import(`../../messages/${locale}/statusReport.json`)).default
  const support = (await import(`../../messages/${locale}/support.json`)).default
  const inspections = (await import(`../../messages/${locale}/inspections.json`)).default
  const conditionMap = (await import(`../../messages/${locale}/conditionMap.json`)).default
  const equipment = (await import(`../../messages/${locale}/equipment.json`)).default
  const setup = (await import(`../../messages/${locale}/setup.json`)).default
  const workshopCalendar = (await import(`../../messages/${locale}/workshopCalendar.json`)).default
  const onboarding = (await import(`../../messages/${locale}/onboarding.json`)).default
  const tireHotel = (await import(`../../messages/${locale}/tireHotel.json`)).default
  const search = (await import(`../../messages/${locale}/search.json`)).default
  const permissions = (await import(`../../messages/${locale}/permissions.json`)).default
  const featureHints = (await import(`../../messages/${locale}/featureHints.json`)).default
  const dataImport = (await import(`../../messages/${locale}/dataImport.json`)).default
  const integrations = (await import(`../../messages/${locale}/integrations.json`)).default
  const timeTracking = (await import(`../../messages/${locale}/timeTracking.json`)).default
  const email = (await import(`../../messages/${locale}/email.json`)).default
  const realtime = (await import(`../../messages/${locale}/realtime.json`)).default
  const faultCodes = (await import(`../../messages/${locale}/faultCodes.json`)).default
  const einvoice = (await import(`../../messages/${locale}/einvoice.json`)).default

  return {
    locale,
    messages: {
      common,
      auth,
      dashboard,
      navigation,
      customers,
      documentLock,
      messages,
      vehicles,
      workOrders,
      workBoard,
      service,
      share,
      pdf,
      portal,
      calendar,
      scheduledMessages,
      inventory,
      reports,
      settings,
      admin,
      notifications,
      quotes,
      billing,
      reminders,
      audit,
      aiChat,
      laborPresets,
      telegram,
      telegramMessages,
      whatsapp,
      messaging,
      statusReport,
      support,
      inspections,
      conditionMap,
      equipment,
      setup,
      workshopCalendar,
      onboarding,
      tireHotel,
      search,
      permissions,
      featureHints,
      dataImport,
      integrations,
      timeTracking,
      email,
      realtime,
      faultCodes,
      einvoice,
    },
  }
})
