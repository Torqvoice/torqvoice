// @vitest-environment node
/**
 * What a customer is told when their request is accepted or turned down.
 * A time is promised only to somebody who picked one: a job made from a
 * request without a time lands in the first free hour, which nobody has
 * agreed on. The workshop here is in Auckland, far from UTC.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

// 09:00 on 10 December in Auckland, still the 9th in UTC.
const ASKED = new Date('2026-12-09T20:00:00Z')

const state = vi.hoisted(() => ({
  request: {} as Record<string, unknown> | null,
  send: null as { channel: string } | null,
  job: null as { startDateTime: Date | null; status: string } | null,
  phone: '+6491234567' as string | null,
}))

const findRequest = vi.hoisted(() => vi.fn())
vi.mock('@/lib/db', () => ({
  db: {
    serviceRequest: { findFirst: findRequest },
    inspectionReminderSend: { findFirst: async () => state.send },
    serviceRecord: { findFirst: async () => state.job },
  },
}))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: object) => Promise<unknown>) => {
    try {
      return { success: true, data: await fn({ organizationId: 'org1', userId: 'u1' }) }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  },
}))
vi.mock('@/lib/demo', () => ({ demoGuard: vi.fn() }))
vi.mock('@/features/inspection-reminders/Lib/settings', () => ({
  loadInspectionReminderSettings: async () => ({
    workshopName: 'Harbour Motors',
    phone: state.phone,
    timeZone: 'Pacific/Auckland',
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '24h',
  }),
}))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'en' }))
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await vi.importActual<typeof import('next-intl')>('next-intl')
  const messages = { portal: (await import('../../../../messages/en/portal.json')).default }
  return {
    getTranslations: async ({ namespace }: { namespace: string }) =>
      createTranslator({ locale: 'en', messages, namespace } as never),
  }
})
vi.mock('@/lib/email', () => ({ orgMailIsSetUp: async () => true }))
vi.mock('@/lib/features', () => ({ getFeatures: async () => ({ sms: true }) }))
vi.mock('@/lib/sms', () => ({
  getOrgSmsProvider: async () => 'twilio',
  normalizeOrgPhone: async (_: string, phone: string) => phone,
}))
const mail = vi.hoisted(() => vi.fn())
const text = vi.hoisted(() => vi.fn())
vi.mock('@/features/email/Lib/sendTemplatedMail', () => ({ sendTemplatedMail: mail }))
vi.mock('@/features/sms/Lib/deliverSms.server', () => ({ deliverSms: text }))

import { getRequestAnswer } from '@/features/customers/Actions/getRequestAnswer'
import { sendRequestAnswer } from '@/features/customers/Actions/sendRequestAnswer'

const accepted = (preferredDate: Date | null = ASKED) => ({
  id: 'req-1',
  status: 'converted',
  preferredDate,
  adminNotes: 'Rang twice\nWork Order: job-1',
  vehicle: { year: 2019, make: 'Volvo', model: 'V60' },
  customer: { id: 'c1', name: 'Alex', email: 'alex@example.com', phone: '+6421000000' },
})

beforeEach(() => {
  mail.mockReset()
  text.mockReset()
  state.request = accepted()
  findRequest.mockReset().mockImplementation(async () => state.request)
  state.send = { channel: 'email' }
  state.job = { startDateTime: ASKED, status: 'pending' }
  state.phone = '+6491234567'
})

describe('the answer to a customer request', () => {
  it("names the time they picked, on the workshop's clock", async () => {
    const { data } = await getRequestAnswer('req-1')
    expect(data?.text).toBe(
      'Harbour Motors has accepted your request. Your 2019 Volvo V60 is booked for 2026-12-10 09:00. Questions? Call +6491234567.'
    )
    expect(data?.calendarTime).toBeNull()
  })

  it('says that the time became another one', async () => {
    state.job = { startDateTime: new Date(ASKED.getTime() + 3_600_000), status: 'pending' }
    const { data } = await getRequestAnswer('req-1')
    expect(data?.text).toContain('was taken')
    expect(data?.text).toContain('2026-12-10 10:00')
  })

  it('promises no time when the customer named none, and shows the workshop where the job is', async () => {
    state.send = null
    const { data } = await getRequestAnswer('req-1')
    expect(data?.text).toContain('will contact you about the time')
    expect(data?.text).not.toContain('2026-12-10')
    expect(data?.calendarTime).toBe(ASKED.toISOString())
  })

  it('turns a request down, and asks nobody to call a workshop without a number', async () => {
    state.request = { ...accepted(), status: 'dismissed', adminNotes: null }
    state.phone = null
    const { data } = await getRequestAnswer('req-1')
    expect(data?.accepted).toBe(false)
    expect(data?.text).toBe(
      "Sorry, Harbour Motors can't take on your request for your 2019 Volvo V60."
    )
  })

  it('goes by text to a customer whose reminder came as a text', async () => {
    state.send = { channel: 'sms' }
    const { data } = await getRequestAnswer('req-1')
    expect(data).toMatchObject({ channel: 'sms', to: '+6421000000' })
  })

  it('has nobody to send to without an address or a number', async () => {
    state.request = {
      ...accepted(),
      customer: { id: 'c1', name: 'Alex', email: null, phone: null },
    }
    expect((await getRequestAnswer('req-1')).data?.channel).toBeNull()
    expect((await sendRequestAnswer({ requestId: 'req-1', text: 'Hi' })).success).toBe(false)
    expect(mail).not.toHaveBeenCalled()
  })

  it('sends the words on screen to the address on file', async () => {
    const result = await sendRequestAnswer({ requestId: 'req-1', text: ' See you Thursday. ' })
    expect(result.success).toBe(true)
    expect(mail.mock.calls[0][1]).toMatchObject({
      to: 'alex@example.com',
      context: { message: 'See you Thursday.' },
    })
    expect(findRequest.mock.calls[0][0].where).toEqual({ id: 'req-1', organizationId: 'org1' })
  })

  it('sends nothing about a request nobody has answered, or an empty message', async () => {
    expect((await sendRequestAnswer({ requestId: 'req-1', text: '  ' })).success).toBe(false)
    state.request = { ...accepted(), status: 'pending' }
    expect((await sendRequestAnswer({ requestId: 'req-1', text: 'Hi' })).success).toBe(false)
    expect(mail).not.toHaveBeenCalled()
  })
})
