import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDateTime } from '@/lib/format'

const inspectionReminderSend = { findUnique: vi.fn(), update: vi.fn() }
const serviceRecord = {
  findUnique: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
}
const serviceRequest = {
  create: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
}
const scheduledMessage = { create: vi.fn() }
const appSetting = { findUnique: vi.fn() }
// A deleted placeholder job takes its custom field values with it.
const customFieldValue = { deleteMany: vi.fn(), count: vi.fn(async () => 0) }
const db = {
  inspectionReminderSend,
  serviceRecord,
  serviceRequest,
  scheduledMessage,
  appSetting,
  customFieldValue,
  // The lock that makes customers take turns, and the job's row held still.
  // What they are for is shown on PostgreSQL in online-booking.db.test.ts.
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(async () => []),
  $transaction: async (work: (tx: unknown) => unknown) => work(db),
}
vi.mock('@/lib/db', () => ({ db }))
// Numbers, taxes and prices a new job; it has tests of its own.
const createDraftRecord = vi.fn()
vi.mock('@/features/vehicles/Lib/createDraftRecord', () => ({ createDraftRecord }))
const logAudit = vi.fn(async (_who: unknown, _event: Record<string, unknown>) => undefined)
vi.mock('@/lib/audit', () => ({ logAudit }))
const notify = vi.fn(async () => undefined)
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('next-intl/server', () => ({
  // Names the language, so a test can tell who a text was written for.
  getTranslations:
    async ({ locale }: { locale: string }) =>
    (key: string, values?: Record<string, unknown>) =>
      `[${locale}] ${key}${values ? ` ${JSON.stringify(values)}` : ''}`,
  getLocale: async () => 'en',
}))
const resolveWorkshopLocale = vi.fn(async () => 'en')
const resolveDocumentLocale = vi.fn(async () => 'en')
vi.mock('@/i18n/locale-from-request', () => ({ resolveWorkshopLocale, resolveDocumentLocale }))
const claimableResource = vi.fn()
vi.mock('@/features/inspection-reminders/Lib/booking', () => ({
  claimableResource,
  availabilityFor: vi.fn(async () => ({
    resources: [{ workBayId: 'bay-1' }],
    days: [],
    firstStart: null,
  })),
}))
const settings = {
  durationMinutes: 60,
  leadDays: 1,
  horizonWeeks: 4,
  walkInReserve: 0,
  linkValidDays: 7,
  bookingMode: 'direct' as 'direct' | 'request',
  phone: '+47 12345678' as string | null,
  workshopName: 'Egeland Auto',
  templateSms: null,
  templateEmailSubject: null,
  templateEmailBody: null,
  workingHours: { start: '08:00', end: '16:00', includeWeekends: false, timeZone: 'Europe/Oslo' },
  timeZone: 'Europe/Oslo',
  timeZoneDetected: false,
  dateFormat: 'dd/MM/yyyy',
  timeFormat: '24h' as '12h' | '24h',
}
vi.mock('@/features/inspection-reminders/Lib/settings', () => ({
  loadInspectionReminderSettings: vi.fn(async () => settings),
}))

const { cancelInspectionBooking, bookInspectionTime, getBookingPage } = await import(
  '@/features/inspection-reminders/Actions/bookingActions'
)

const { freezeOrganization, unfreezeOrganization } = await import('@/lib/backup/freeze')

// Each test has a link of its own: one link takes only so many taps a minute.
let TOKEN = ''
let links = 0
const JOB = { id: 'rec-1', vehicleId: 'v-1', invoiceNumber: '2026-1044' }
const future = new Date(Date.now() + 3 * 86_400_000)
function send(over: Record<string, unknown> = {}) {
  return {
    id: 'send-1',
    organizationId: 'org-a',
    customerId: 'cust-1',
    vehicleId: 'v-1',
    dueAt: new Date(Date.now() + 30 * 86_400_000),
    expiresAt: new Date(Date.now() + 37 * 86_400_000),
    bookedAt: null,
    cancelledAt: null,
    bookedServiceRecordId: null,
    bookedServiceRequestId: null,
    channel: 'sms',
    recipient: '+47 90000000',
    campaign: { createdById: 'user-1' },
    vehicle: {
      year: 2019,
      make: 'Volvo',
      model: 'V90',
      licensePlate: 'EV11223',
      isArchived: false,
      customerId: 'cust-1',
      soldReportedAt: null,
    },
    customer: { name: 'Kari', taxExempt: false },
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  links += 1
  TOKEN = `abcdefghijklmnopqrst${String(links).padStart(4, '0')}`
  settings.phone = '+47 12345678'
  resolveWorkshopLocale.mockResolvedValue('en')
  resolveDocumentLocale.mockResolvedValue('en')
  settings.bookingMode = 'direct'
  settings.timeZone = 'Europe/Oslo'
  settings.dateFormat = 'dd/MM/yyyy'
  settings.timeFormat = '24h'
  appSetting.findUnique.mockResolvedValue(null)
  createDraftRecord.mockResolvedValue({ id: 'rec-1' })
  serviceRecord.update.mockResolvedValue({
    id: 'rec-1',
    vehicleId: 'v-1',
    invoiceNumber: '2026-1044',
  })
  serviceRecord.updateMany.mockResolvedValue({ count: 1 })
  serviceRequest.create.mockResolvedValue({ id: 'req-1' })
  inspectionReminderSend.update.mockResolvedValue({})
  scheduledMessage.create.mockResolvedValue({ id: 'msg-1' })
  claimableResource.mockResolvedValue({ workBayId: 'bay-1' })
  serviceRecord.deleteMany.mockResolvedValue({ count: 1 })
})

describe('booking link', () => {
  it('rejects a malformed or unknown token without touching anything', async () => {
    expect(await getBookingPage('short')).toBeNull()
    inspectionReminderSend.findUnique.mockResolvedValue(null)
    expect(await getBookingPage(TOKEN)).toBeNull()
    expect(await bookInspectionTime({ token: TOKEN, start: future.toISOString() })).toEqual({
      ok: false,
      reason: 'closed',
    })
    expect(createDraftRecord).not.toHaveBeenCalled()
  })

  it('books a scheduled work order in the free bay, tells the desk and confirms to the customer', async () => {
    inspectionReminderSend.findUnique.mockResolvedValue(send())
    const result = await bookInspectionTime({
      token: TOKEN,
      start: future.toISOString(),
      note: 'Keys in the box',
    })
    expect(result).toEqual({ ok: true })
    const [opener, job] = createDraftRecord.mock.calls[0]
    // Opened by nobody at the workshop: not by whoever sent the reminder.
    expect(opener).toEqual({ organizationId: 'org-a', userId: null })
    expect(job).toMatchObject({
      workBayId: 'bay-1',
      customerId: 'cust-1',
      customerExempt: false,
      vehicleId: 'v-1',
    })
    expect(job.endDateTime.getTime() - job.startDateTime.getTime()).toBe(60 * 60_000)
    expect(serviceRecord.update.mock.calls[0][0]).toMatchObject({
      where: { id: 'rec-1' },
      data: {
        status: 'scheduled',
        type: 'inspection',
        bookingSource: 'online',
        description: 'Keys in the box',
      },
    })
    // Which is what tells webhooks and connected calendars of it.
    expect(logAudit.mock.calls[0]).toMatchObject([
      { organizationId: 'org-a' },
      { action: 'service.create', entity: 'ServiceRecord', entityId: 'rec-1' },
    ])
    expect(inspectionReminderSend.update.mock.calls[0][0].data.bookedServiceRecordId).toBe('rec-1')
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-a', type: 'online_booking' })
    )
    const confirmation = scheduledMessage.create.mock.calls[0][0].data
    expect(confirmation.channel).toBe('sms')
    expect(confirmation.recipient).toBe('+47 90000000')
    expect(confirmation.frequency).toBe('once')
  })

  it('tells the desk and the customer the booked time on the workshop clock, not the server clock', async () => {
    const slot = new Date('2026-12-02T07:00:00Z')
    const format = (timeZone?: string) => formatDateTime(slot, 'dd/MM/yyyy', '24h', timeZone)
    // A workshop whose clock reads differently from the machine running the
    // tests, wherever that is: no two of these agree at this hour, so at
    // least one is not the host's, and the test never passes by coincidence.
    const workshopZone = ['Pacific/Auckland', 'America/Los_Angeles', 'Asia/Kolkata'].find(
      (zone) => format(zone) !== format()
    ) as string
    settings.timeZone = workshopZone
    inspectionReminderSend.findUnique.mockResolvedValue(
      send({ dueAt: new Date('2026-12-20T00:00:00Z'), expiresAt: new Date('2026-12-30T00:00:00Z') })
    )
    vi.setSystemTime(new Date('2026-11-20T00:00:00Z'))
    try {
      await bookInspectionTime({ token: TOKEN, start: slot.toISOString() })
    } finally {
      vi.useRealTimers()
    }
    const onWorkshopClock = format(workshopZone)
    expect(format()).not.toBe(onWorkshopClock)
    const [notice] = notify.mock.calls as unknown as [{ message: string }][]
    expect(notice[0].message).toContain(onWorkshopClock)
    expect(scheduledMessage.create.mock.calls[0][0].data.body).toContain(onWorkshopClock)
  })

  it("writes the booked time in the workshop's date format and clock", async () => {
    // 07:00 UTC on 2 December is 20:00 that evening in Auckland.
    const slot = new Date('2026-12-02T07:00:00Z')
    settings.timeZone = 'Pacific/Auckland'
    inspectionReminderSend.findUnique.mockResolvedValue(
      send({ dueAt: new Date('2026-12-20T00:00:00Z'), expiresAt: new Date('2026-12-30T00:00:00Z') })
    )
    vi.setSystemTime(new Date('2026-11-20T00:00:00Z'))
    try {
      await bookInspectionTime({ token: TOKEN, start: slot.toISOString() })
      settings.dateFormat = 'MM/dd/yyyy'
      settings.timeFormat = '12h'
      await bookInspectionTime({ token: TOKEN, start: slot.toISOString() })
    } finally {
      vi.useRealTimers()
    }
    const bodies = scheduledMessage.create.mock.calls.map((call) => call[0].data.body as string)
    expect(bodies[0]).toContain('02/12/2026 20:00')
    expect(bodies[1]).toContain('12/02/2026 08:00 PM')
  })

  it('refuses a slot that was taken in the meantime', async () => {
    inspectionReminderSend.findUnique.mockResolvedValue(send())
    claimableResource.mockResolvedValue(null)
    expect(await bookInspectionTime({ token: TOKEN, start: future.toISOString() })).toEqual({
      ok: false,
      reason: 'taken',
    })
    expect(createDraftRecord).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('refuses an expired link, but keeps showing the page', async () => {
    inspectionReminderSend.findUnique.mockResolvedValue(
      send({ expiresAt: new Date(Date.now() - 1000) })
    )
    const page = await getBookingPage(TOKEN)
    expect(page?.state).toBe('expired')
    expect(page?.workshop.phone).toBe('+47 12345678')
    expect(await bookInspectionTime({ token: TOKEN, start: future.toISOString() })).toEqual({
      ok: false,
      reason: 'closed',
    })
  })

  it('creates a request instead when the workshop wants to approve first', async () => {
    settings.bookingMode = 'request'
    inspectionReminderSend.findUnique.mockResolvedValue(send())
    const result = await bookInspectionTime({ token: TOKEN, start: future.toISOString() })
    expect(result).toEqual({ ok: true })
    expect(createDraftRecord).not.toHaveBeenCalled()
    expect(serviceRequest.create.mock.calls[0][0].data.preferredDate).toEqual(future)
  })

  it('cancels only the placeholder the link created, and frees the link for a new time', async () => {
    inspectionReminderSend.findUnique.mockResolvedValue(
      send({ bookedAt: new Date(), bookedServiceRecordId: 'rec-1' })
    )
    serviceRecord.findUnique.mockResolvedValue({
      ...JOB,
      startDateTime: future,
      endDateTime: new Date(future.getTime() + 3_600_000),
      status: 'scheduled',
    })
    await cancelInspectionBooking(TOKEN)
    expect(serviceRecord.deleteMany.mock.calls[0][0].where).toMatchObject({
      id: 'rec-1',
      organizationId: 'org-a',
      bookingSource: 'online',
      status: 'scheduled',
    })
    expect(inspectionReminderSend.update.mock.calls[0][0].data.bookedServiceRecordId).toBeNull()
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'online_booking_cancelled' })
    )
    // The placeholder is gone, and so are the custom field values on it.
    expect(customFieldValue.deleteMany).toHaveBeenCalledWith({
      where: {
        entityType: 'service_record',
        entityId: { in: ['rec-1'] },
        field: { organizationId: 'org-a' },
      },
    })
    expect(logAudit.mock.calls.map(([, event]) => [event.action, event.entityId])).toEqual([
      ['service.delete', 'rec-1'],
    ])
  })

  it('keeps a job with something on it, takes its time away and says so', async () => {
    inspectionReminderSend.findUnique.mockResolvedValue(
      send({ bookedAt: new Date(), bookedServiceRecordId: 'rec-1' })
    )
    serviceRecord.findUnique.mockResolvedValue({
      ...JOB,
      startDateTime: future,
      endDateTime: new Date(future.getTime() + 3_600_000),
      status: 'scheduled',
    })
    serviceRecord.deleteMany.mockResolvedValue({ count: 0 })

    await cancelInspectionBooking(TOKEN)

    expect(serviceRecord.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'rec-1', organizationId: 'org-a' },
      data: { startDateTime: null, endDateTime: null },
    })
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'online_booking_cancelled',
        entityUrl: '/vehicles/v-1/service/rec-1',
      })
    )
    expect(logAudit.mock.calls.map(([, event]) => event.action)).toEqual(['service.update'])
  })

  it('keeps the custom field values of a job somebody started before the cancel landed', async () => {
    inspectionReminderSend.findUnique.mockResolvedValue(
      send({ bookedAt: new Date(), bookedServiceRecordId: 'rec-1' })
    )
    serviceRecord.findUnique.mockResolvedValue({
      ...JOB,
      startDateTime: future,
      endDateTime: new Date(future.getTime() + 3_600_000),
      status: 'scheduled',
    })
    // Still a placeholder when looked up, in progress by the time of the delete.
    serviceRecord.deleteMany.mockResolvedValue({ count: 0 })
    serviceRecord.updateMany.mockResolvedValue({ count: 0 })

    await cancelInspectionBooking(TOKEN)

    expect(customFieldValue.deleteMany).not.toHaveBeenCalled()
  })

  it('books and cancels nothing while the workshop is being restored', async () => {
    freezeOrganization('org-a')
    try {
      inspectionReminderSend.findUnique.mockResolvedValue(send())
      expect(await bookInspectionTime({ token: TOKEN, start: future.toISOString() })).toEqual({
        ok: false,
        reason: 'later',
      })
      expect(createDraftRecord).not.toHaveBeenCalled()
      expect(serviceRequest.create).not.toHaveBeenCalled()

      inspectionReminderSend.findUnique.mockResolvedValue(
        send({ bookedAt: new Date(), bookedServiceRecordId: 'rec-1' })
      )
      serviceRecord.findUnique.mockResolvedValue({
        ...JOB,
        startDateTime: future,
        endDateTime: new Date(future.getTime() + 3_600_000),
        status: 'scheduled',
      })
      expect(await cancelInspectionBooking(TOKEN)).toEqual({ ok: false, reason: 'later' })
      expect(serviceRecord.deleteMany).not.toHaveBeenCalled()
      expect(inspectionReminderSend.update).not.toHaveBeenCalled()
      expect(notify).not.toHaveBeenCalled()
    } finally {
      unfreezeOrganization('org-a')
    }
  })

  // Next.js hides what an action throws from a production build, so a refusal
  // is an answer the page can put into words.
  it('says why a tap booked nothing instead of throwing', async () => {
    inspectionReminderSend.findUnique.mockResolvedValue(send())
    claimableResource.mockResolvedValue(null)
    const tap = () => bookInspectionTime({ token: TOKEN, start: future.toISOString() })
    for (let i = 0; i < 30; i += 1) expect(await tap()).toEqual({ ok: false, reason: 'taken' })
    expect(await tap()).toEqual({ ok: false, reason: 'later' })
  })

  it("writes to the desk and to the customer in the workshop's languages, with the plate", async () => {
    resolveWorkshopLocale.mockResolvedValue('nb')
    resolveDocumentLocale.mockResolvedValue('de')
    inspectionReminderSend.findUnique.mockResolvedValue(send())
    await bookInspectionTime({ token: TOKEN, start: future.toISOString() })
    expect(createDraftRecord.mock.calls[0][1].title).toMatch(/^\[nb\]/)
    const [notice] = notify.mock.calls as unknown as [{ title: string; message: string }][]
    expect(notice[0].title).toMatch(/^\[nb\]/)
    expect(notice[0].message).toContain('2019 Volvo V90 (EV11223)')
    expect(scheduledMessage.create.mock.calls[0][0].data.body).toMatch(/^\[de\] confirmationBody /)
  })

  it('does not ask the customer to call a workshop that has given no number', async () => {
    settings.phone = null
    inspectionReminderSend.findUnique.mockResolvedValue(send())
    await bookInspectionTime({ token: TOKEN, start: future.toISOString() })
    settings.bookingMode = 'request'
    await bookInspectionTime({ token: TOKEN, start: future.toISOString() })
    const bodies = scheduledMessage.create.mock.calls.map((call) => call[0].data.body as string)
    expect(bodies[0]).toContain('confirmationBodyNoPhone')
    expect(bodies[1]).toContain('confirmationBodyRequestNoPhone')
  })

  it.each([
    ['archived', { isArchived: true }],
    ['reported sold', { soldReportedAt: new Date() }],
    ['moved to another customer', { customerId: 'cust-2' }],
  ])('takes no booking for a vehicle that is %s', async (_what, over) => {
    const base = send()
    inspectionReminderSend.findUnique.mockResolvedValue({
      ...base,
      vehicle: { ...base.vehicle, ...over },
    })
    expect(await getBookingPage(TOKEN)).toMatchObject({ state: 'expired', canRebook: false })
    expect(await bookInspectionTime({ token: TOKEN, start: future.toISOString() })).toEqual({
      ok: false,
      reason: 'closed',
    })
    expect(createDraftRecord).not.toHaveBeenCalled()
  })

  it("keeps the new owner's plate to itself", async () => {
    const base = send()
    inspectionReminderSend.findUnique.mockResolvedValue({
      ...base,
      vehicle: { ...base.vehicle, customerId: 'cust-2', licensePlate: 'NEW123' },
    })
    expect((await getBookingPage(TOKEN))?.vehicle.licensePlate).toBeNull()
  })

  describe('once there is a booking', () => {
    const now = new Date('2026-11-20T10:00:00Z')
    const at = (start: string, status = 'scheduled') => {
      inspectionReminderSend.findUnique.mockResolvedValue(
        send({
          bookedAt: new Date('2026-11-01T10:00:00Z'),
          bookedServiceRecordId: 'rec-1',
          dueAt: new Date('2026-12-20T00:00:00Z'),
          expiresAt: new Date('2026-12-27T00:00:00Z'),
        })
      )
      serviceRecord.findUnique.mockResolvedValue({
        ...JOB,
        startDateTime: new Date(start),
        endDateTime: new Date(new Date(start).getTime() + 3_600_000),
        status,
      })
    }
    beforeEach(() => {
      vi.setSystemTime(now)
      return () => void vi.useRealTimers()
    })

    it('still shows the booking to a customer who is five minutes late', async () => {
      at('2026-11-20T09:55:00Z')
      expect(await getBookingPage(TOKEN)).toMatchObject({
        state: 'past',
        booking: { start: '2026-11-20T09:55:00.000Z' },
      })
    })

    it('offers a new time when the booked day went by and nothing was done', async () => {
      at('2026-11-18T09:00:00Z')
      expect((await getBookingPage(TOKEN))?.state).not.toBe('past')
      at('2026-11-18T09:00:00Z', 'completed')
      expect((await getBookingPage(TOKEN))?.state).toBe('past')
    })

    it('does not tell the customer it is cancelled while the job is being worked on', async () => {
      at('2026-11-21T09:00:00Z', 'in-progress')
      expect(await getBookingPage(TOKEN)).toMatchObject({
        state: 'booked',
        booking: { canCancel: false },
      })
      expect(await cancelInspectionBooking(TOKEN)).toEqual({ ok: false, reason: 'closed' })
      expect(inspectionReminderSend.update).not.toHaveBeenCalled()
      expect(notify).not.toHaveBeenCalled()
    })

    it('says so when the workshop took the booking off its calendar', async () => {
      at('2026-11-21T09:00:00Z', 'cancelled')
      expect(await getBookingPage(TOKEN)).toMatchObject({ booking: null, lostBooking: true })
    })
  })
})
