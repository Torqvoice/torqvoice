// @vitest-environment node
/**
 * What the app writes to a customer is in the workshop's language, whoever
 * presses the button. Here a Norwegian workshop has somebody signed in who
 * reads the app in English.
 */
import { createTranslator } from 'use-intl/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const VIEWER = 'en'

vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'nb' }))
// As next-intl does with src/i18n/request.ts: the locale asked for, or else
// the language of the person making the request.
vi.mock('next-intl/server', () => ({
  getLocale: async () => VIEWER,
  getTranslations: async (asked: string | { locale: string; namespace: string }) => {
    const { locale, namespace } =
      typeof asked === 'string' ? { locale: VIEWER, namespace: asked } : asked
    const file = namespace.split('.')[0]
    const messages = (await import(`../../../../messages/${locale}/${file}.json`)).default
    return createTranslator({ locale, messages: { [file]: messages }, namespace } as never)
  },
}))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: object) => Promise<unknown>) => ({
    success: true,
    data: await fn({ organizationId: 'org_1', userId: 'user_1' }),
  }),
}))

const { db } = vi.hoisted(() => ({
  db: {
    appSetting: { findMany: vi.fn(async () => []) },
    organization: { findUnique: vi.fn(async () => ({ name: 'Fjord Bil' })) },
    user: { findUnique: vi.fn(async () => ({ name: 'Ola' })) },
    statusReport: { findFirst: vi.fn(), update: vi.fn() },
    tireSet: { findFirst: vi.fn() },
  },
}))
vi.mock('@/lib/db', () => ({ db }))

const sendSmsToCustomer = vi.hoisted(() => vi.fn())
const sendNotificationEmail = vi.hoisted(() => vi.fn())
vi.mock('@/features/sms/Actions/smsActions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/sms/Actions/smsActions')>()),
  sendSmsToCustomer,
}))
vi.mock('@/features/email/Actions/emailActions', () => ({ sendNotificationEmail }))
vi.mock('@/features/telegram/Actions/telegramActions', () => ({ sendTelegramToCustomer: vi.fn() }))
vi.mock('@/features/sms/Lib/deliverSms.server', () => ({ deliverSms: vi.fn() }))
vi.mock('@/lib/sms', () => ({ getPlatformSmsAllowance: vi.fn(), normalizeOrgPhone: vi.fn() }))
vi.mock('@/features/scheduled-messages/Lib/availableChannels', () => ({
  getAvailableChannels: async () => ['sms', 'email'],
}))
vi.mock('@/features/scheduled-messages/Lib/dispatchScheduledMessage', () => ({
  dispatchScheduledMessage: vi.fn(),
}))
vi.mock('@/features/tire-hotel/Lib/tireHotelSettings', () => ({ requireTireHotel: vi.fn() }))
const shop = vi.hoisted(() => ({ phone: '+4712345678' as string | null }))
const firstStart = vi.hoisted(() => ({ value: '2026-09-01T06:00:00.000Z' as string | null }))
vi.mock('@/features/inspection-reminders/Lib/booking', () => ({
  availabilityFor: async () => ({ resources: [], days: [], firstStart: firstStart.value }),
}))
vi.mock('@/features/inspection-reminders/Lib/settings', () => ({
  loadInspectionReminderSettings: async () => ({
    phone: shop.phone,
    workshopName: 'Fjord Bil',
    timeZone: 'Europe/Oslo',
    dateFormat: 'd MMMM yyyy',
    templateSms: null,
    templateEmailSubject: null,
    templateEmailBody: null,
  }),
}))
vi.mock('@/features/inspection-reminders/Lib/candidates', () => ({
  reminderCandidates: async () => [
    {
      vehicleId: 'veh_1',
      customerId: 'cust_1',
      customerName: 'Kari',
      vehicle: '2020 Volvo V60',
      licensePlate: 'AB12345',
      dueAt: '2026-10-15T10:00:00Z',
      recipient: '+4712345678',
      overdue: false,
      excluded: null,
      lastRemindedAt: null,
    },
  ],
}))

import { previewInspectionReminders } from '@/features/inspection-reminders/Actions/inspectionReminderActions'
import { getSmsTemplates } from '@/features/sms/Actions/smsActions'
import { sendStatusReport } from '@/features/status-reports/Actions/sendStatusReport'
import { getMessageContext } from '@/features/tire-hotel/Actions/messageCustomerActions'

const customer = {
  id: 'cust_1',
  name: 'Kari',
  email: 'kari@example.com',
  phone: '+4712345678',
  telegramChatId: null,
}
const vehicle = { year: 2020, make: 'Volvo', model: 'V60', licensePlate: 'AB12345', mileage: 1 }

beforeEach(() => {
  vi.clearAllMocks()
  sendSmsToCustomer.mockResolvedValue({ success: true })
  sendNotificationEmail.mockResolvedValue({ success: true })
})

describe("in the workshop's language", () => {
  it('a status report is sent', async () => {
    db.statusReport.findFirst.mockResolvedValue({
      id: 'rep_1',
      publicToken: 'tok',
      serviceRecord: { title: 'Service', customer, vehicle: { ...vehicle, customer } },
      inspection: null,
    })
    await sendStatusReport({
      statusReportId: 'rep_1',
      channels: { sms: true, email: true, telegram: false },
    })
    expect(sendSmsToCustomer.mock.calls[0][0].body).toContain(
      'vi har en statusoppdatering på din 2020 Volvo V60'
    )
    expect(sendNotificationEmail.mock.calls[0][0].subject).toBe(
      'Statusoppdatering for kjøretøy - 2020 Volvo V60'
    )
  })

  it('the notify dialog gets its subjects, with the status by name', async () => {
    const { data } = await getSmsTemplates()
    expect(data?.notify.statusChangeSubjects['waiting-parts']).toBe(
      'Kjøretøystatus oppdatert: Venter på deler'
    )
    expect(data?.notify.statusSubject).toBe('Oppdatering av servicestatus')
    expect(data?.notify.paymentSubject).toBe('Betalingsbekreftelse')
    expect(data?.notify.customStatusMessage).toBe(
      'Hei {customer_name}, en oppdatering om din {vehicle}: {status}. {company_name}'
    )
  })

  it('a tire set message is written', async () => {
    db.tireSet.findFirst.mockResolvedValue({
      id: 'set_1',
      reference: null,
      season: 'winter',
      size: null,
      location: null,
      customer,
      vehicle,
    })
    const { data } = await getMessageContext('set_1')
    expect(data?.words.season).toBe('Vinter')
    expect(data?.words.bodies.stored).toMatch(/^Hei \{customer_name\}/)
  })

  it('an inspection reminder starts, down to the month in the date', async () => {
    const { data } = await previewInspectionReminders({ windowDays: 30, channel: 'sms' })
    expect(data?.template.body).toMatch(/^Hei/)
    expect(data?.sample?.body).toContain('oktober')
  })

  it.each([
    'sms',
    'email',
  ] as const)('an inspection reminder by %s asks nobody to call a workshop without a number', async (channel) => {
    const withNumber = await previewInspectionReminders({ windowDays: 30, channel })
    expect(withNumber.data?.template.body).toContain('{phone}')
    shop.phone = null
    try {
      const { data } = await previewInspectionReminders({ windowDays: 30, channel })
      expect(data?.template.body).toMatch(/^Hei/)
      expect(data?.template.body).toContain('{bookingLink}')
      expect(data?.template.body).not.toContain('{phone}')
    } finally {
      shop.phone = '+4712345678'
    }
  })

  it('the preview says when the customers can first book, or that they cannot', async () => {
    const ask = () => previewInspectionReminders({ windowDays: 30, channel: 'sms' })
    expect((await ask()).data?.firstStart).toBe('2026-09-01T06:00:00.000Z')
    firstStart.value = null
    expect((await ask()).data?.firstStart).toBeNull()
  })
})
