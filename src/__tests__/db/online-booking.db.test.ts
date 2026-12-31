/**
 * Booking and cancelling from a reminder link, on a real PostgreSQL
 * (`npm run test:db` with E2E_DATABASE_URL set).
 *
 * The unit tests mock the database, so they cannot show what these do: that
 * the job a customer books is written like any other (number, tax, shop fee,
 * warranty), that two customers who tap the same time together cannot both
 * have it, and that a cancel only takes a job nobody has put anything on.
 *
 * It makes a workshop of its own for each test and removes them again; it
 * empties nothing.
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

// Set before the app's modules load, so the client connects to the test database.
process.env.DATABASE_URL = url

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string, values?: Record<string, unknown>) =>
    `${key}${values ? ` ${JSON.stringify(values)}` : ''}`,
  getLocale: async () => 'en',
}))

// Somebody at the desk of the workshop the test at hand runs in.
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (action: (ctx: { userId: string; organizationId: string }) => unknown) => {
    try {
      return { success: true, data: await action({ userId, organizationId }) }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  },
}))

const stamp = randomUUID().slice(0, 8)
const DAY = 86_400_000

let db: typeof import('@/lib/db')['db']
let actions: typeof import('@/features/inspection-reminders/Actions/bookingActions')
let userId = ''
const workshops: string[] = []

/** The workshop the test at hand runs in: one bay, open every day. */
let organizationId = ''
let workBayId = ''

const SETTINGS: Record<string, string> = {
  'workshop.timezone': 'Pacific/Auckland',
  'workshop.invoicePrefix': 'WO-',
  'workshop.taxEnabled': 'true',
  'workshop.defaultTaxRate': '25',
  'invoice.shopFeeEnabled': 'true',
  'invoice.shopFeeMode': 'flat',
  'invoice.shopFeeAmount': '40',
  'warranty.defaultStatus': 'included',
  'warranty.defaultMonths': '12',
  'warranty.applyToWorkOrders': 'true',
  'workboard.workDayStart': '08:00',
  'workboard.workDayEnd': '16:00',
  'workboard.showWeekends': 'true',
}

const setting = (key: string, value: string) =>
  db.appSetting.upsert({
    where: { organizationId_key: { organizationId, key } },
    create: { organizationId, userId, key, value },
    update: { value },
  })

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  actions = await import('@/features/inspection-reminders/Actions/bookingActions')
  userId = (
    await db.user.create({
      data: { name: `Desk ${stamp}`, email: `online-booking-${stamp}@example.com` },
    })
  ).id
})

async function newWorkshop() {
  organizationId = (await db.organization.create({ data: { name: `Online ${stamp}` } })).id
  workshops.push(organizationId)
  for (const [key, value] of Object.entries(SETTINGS)) await setting(key, value)
  workBayId = (await db.workBay.create({ data: { name: 'Bay 1', organizationId } })).id
}

beforeEach(newWorkshop)

afterAll(async () => {
  // Everything a workshop has goes with it.
  if (workshops.length) await db.organization.deleteMany({ where: { id: { in: workshops } } })
  if (userId) await db.user.deleteMany({ where: { id: userId } })
})

/** A customer with a car who was sent a booking link. */
async function link(opts: { taxExempt?: boolean; sentBy?: string } = {}) {
  const customer = await db.customer.create({
    data: { name: 'Kari', organizationId, userId, taxExempt: opts.taxExempt ?? false },
  })
  const vehicle = await db.vehicle.create({
    data: {
      make: 'Volvo',
      model: '240',
      year: 1990,
      organizationId,
      userId,
      customerId: customer.id,
    },
  })
  const campaign = await db.inspectionReminderCampaign.create({
    data: {
      organizationId,
      createdById: opts.sentBy ?? userId,
      idempotencyToken: randomUUID(),
      windowDays: 60,
      channel: 'sms',
      body: 'Time for your inspection',
    },
  })
  const token = randomUUID()
  await db.inspectionReminderSend.create({
    data: {
      organizationId,
      campaignId: campaign.id,
      customerId: customer.id,
      vehicleId: vehicle.id,
      token,
      channel: 'sms',
      recipient: '+47 90000000',
      dueAt: new Date(Date.now() + 40 * DAY),
      expiresAt: new Date(Date.now() + 30 * DAY),
    },
  })
  return { token, vehicleId: vehicle.id, customerId: customer.id }
}

const firstStart = async (token: string) => {
  const page = await actions.getBookingPage(token)
  if (!page?.firstStart) throw new Error(`Nothing to book: ${page?.state}`)
  return page.firstStart
}

/** A customer who has booked the first time on offer, and the job that made. */
async function booked() {
  const customer = await link()
  const start = await firstStart(customer.token)
  await actions.bookInspectionTime({ token: customer.token, start })
  const job = await db.serviceRecord.findFirstOrThrow({
    where: { organizationId, vehicleId: customer.vehicleId },
  })
  return { ...customer, start, job }
}

const events = (entityId: string) =>
  db.auditLog
    .findMany({ where: { organizationId, entityId }, orderBy: { timestamp: 'asc' } })
    .then((rows) => rows.map((row) => row.action))

const lastNotice = () =>
  db.notification.findFirstOrThrow({
    where: { organizationId, type: 'online_booking_cancelled' },
    orderBy: { createdAt: 'desc' },
  })

describe('a job booked from a reminder link', () => {
  it('is numbered, taxed and given the shop fee and warranty like any other job', async () => {
    const { job, start } = await booked()

    expect(job).toMatchObject({
      invoiceNumber: 'WO-1001',
      taxRate: 25,
      subtotal: 40,
      taxAmount: 10,
      totalAmount: 50,
      warrantyStatus: 'included',
      warrantyMonths: 12,
      status: 'scheduled',
      type: 'inspection',
      bookingSource: 'online',
      workBayId,
      startDateTime: new Date(start),
      // Nobody at the workshop opened it, whoever sent the reminder.
      createdById: null,
    })
    expect(await events(job.id)).toEqual(['service.create'])
  })

  it('is assigned to the technician new jobs are given', async () => {
    const technician = await db.technician.create({ data: { name: 'Ola', organizationId } })
    await setting('workshop.defaultTechnicianId', technician.id)

    const { job } = await booked()

    expect(job).toMatchObject({ technicianId: technician.id, techName: 'Ola' })
  })

  it('charges no tax to a customer who is exempt', async () => {
    const { token, vehicleId } = await link({ taxExempt: true })
    await actions.bookInspectionTime({ token, start: await firstStart(token) })

    const job = await db.serviceRecord.findFirstOrThrow({ where: { vehicleId } })
    expect(job).toMatchObject({ taxRate: 0, taxAmount: 0, totalAmount: 40 })
  })

  it('is booked even when whoever sent the reminder has left', async () => {
    const { token, vehicleId } = await link({ sentBy: 'gone' })
    await actions.bookInspectionTime({ token, start: await firstStart(token) })

    expect(await db.serviceRecord.count({ where: { vehicleId, status: 'scheduled' } })).toBe(1)
  })
})

describe('two bookings that arrive together', () => {
  it('gives the one free bay to one of two customers', async () => {
    const [one, two] = [await link(), await link()]
    const start = await firstStart(one.token)

    const results = await Promise.all([
      actions.bookInspectionTime({ token: one.token, start }),
      actions.bookInspectionTime({ token: two.token, start }),
    ])

    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: 'taken' })
    expect(await db.serviceRecord.count({ where: { organizationId } })).toBe(1)
  })

  it('books a double tap once, even with another bay free', async () => {
    await db.workBay.create({ data: { name: 'Bay 2', organizationId } })
    const { token } = await link()
    const start = await firstStart(token)

    const results = await Promise.all([
      actions.bookInspectionTime({ token, start }),
      actions.bookInspectionTime({ token, start }),
    ])

    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(await db.serviceRecord.count({ where: { organizationId } })).toBe(1)
    expect(await db.scheduledMessage.count({ where: { organizationId } })).toBe(1)
  })

  it('gives two cars in two bays at once one technician only once', async () => {
    await db.workBay.create({ data: { name: 'Bay 2', organizationId } })
    const usual = await db.technician.create({ data: { name: 'Ola', organizationId } })
    await setting('workshop.defaultTechnicianId', usual.id)
    const [one, two] = [await link(), await link()]
    const start = await firstStart(one.token)

    await Promise.all([
      actions.bookInspectionTime({ token: one.token, start }),
      actions.bookInspectionTime({ token: two.token, start }),
    ])

    const jobs = await db.serviceRecord.findMany({ where: { organizationId } })
    expect(new Set(jobs.map((job) => job.workBayId)).size).toBe(2)
    expect(jobs.map((job) => job.technicianId).sort()).toEqual([usual.id, null].sort())
  })

  it('books in more workshops at once than there are database connections', async () => {
    const bookings: { token: string; start: string }[] = []
    for (let i = 0; i < 14; i++) {
      if (i > 0) await newWorkshop()
      const { token } = await link()
      bookings.push({ token, start: await firstStart(token) })
    }

    const results = await Promise.all(bookings.map((b) => actions.bookInspectionTime(b)))

    expect(results.filter((r) => !r.ok)).toEqual([])
  })

  it('asks for a double tap once when the workshop approves first', async () => {
    await setting('inspectionReminders.bookingMode', 'request')
    const { token } = await link()
    const start = await firstStart(token)

    await Promise.all([
      actions.bookInspectionTime({ token, start }),
      actions.bookInspectionTime({ token, start }),
    ])

    expect(await db.serviceRequest.count({ where: { organizationId } })).toBe(1)
  })
})

describe('cancelling from the link', () => {
  it('deletes the job when all it carries is the automatic shop fee', async () => {
    const { token, job, start, vehicleId } = await booked()

    await actions.cancelInspectionBooking(token)

    expect(await db.serviceRecord.findUnique({ where: { id: job.id } })).toBeNull()
    expect(await events(job.id)).toEqual(['service.create', 'service.delete'])
    expect(await lastNotice()).toMatchObject({ entityType: 'vehicle', entityId: vehicleId })
    expect(await firstStart(token)).toBe(start)
  })

  /** The workshop's own field for work orders. */
  const ownField = () =>
    db.customFieldDefinition.create({
      data: {
        organizationId,
        userId,
        name: 'key_tag',
        label: 'Key tag',
        fieldType: 'text',
        entityType: 'service_record',
      },
    })

  const TOUCHED: [string, (id: string) => Promise<unknown>][] = [
    [
      'a deposit',
      (id) => db.payment.create({ data: { serviceRecordId: id, amount: 500, method: 'card' } }),
    ],
    [
      'parts',
      (id) =>
        db.servicePart.create({ data: { serviceRecordId: id, name: 'Oil filter', quantity: 2 } }),
    ],
    [
      'labor',
      (id) => db.serviceLabor.create({ data: { serviceRecordId: id, description: 'Brakes' } }),
    ],
    [
      'an issued invoice',
      (id) => db.serviceRecord.update({ where: { id }, data: { issuedAt: new Date() } }),
    ],
    [
      'a file',
      (id) =>
        db.serviceAttachment.create({
          data: {
            serviceRecordId: id,
            fileName: 'car.jpg',
            fileUrl: `/api/protected/files/${organizationId}/services/car.jpg`,
            fileType: 'image/jpeg',
            fileSize: 1,
          },
        }),
    ],
    [
      "an answer in one of the workshop's own fields",
      async (id) =>
        db.customFieldValue.create({
          data: {
            fieldId: (await ownField()).id,
            entityId: id,
            entityType: 'service_record',
            value: 'Hook 7',
          },
        }),
    ],
    [
      'a condition',
      (id) => db.serviceConcern.create({ data: { serviceRecordId: id, description: 'Rattles' } }),
    ],
    [
      'a note',
      (id) => db.serviceRecord.update({ where: { id }, data: { diagnosticNotes: 'Bring keys' } }),
    ],
  ]

  it.each(TOUCHED)('keeps a job with %s, frees its slot and tells the desk', async (_, touch) => {
    const { token, job, start } = await booked()
    await touch(job.id)

    await actions.cancelInspectionBooking(token)

    expect(await db.serviceRecord.findUnique({ where: { id: job.id } })).toMatchObject({
      invoiceNumber: job.invoiceNumber,
      startDateTime: null,
      endDateTime: null,
    })
    expect(await events(job.id)).toEqual(['service.create', 'service.update'])
    // The notice opens the job that was kept.
    expect(await lastNotice()).toMatchObject({ entityType: 'service_record', entityId: job.id })
    expect(await firstStart(token)).toBe(start)
  })

  it('keeps the deposit and the parts on a job it keeps', async () => {
    const { token, job } = await booked()
    await db.payment.create({ data: { serviceRecordId: job.id, amount: 500, method: 'card' } })
    await db.servicePart.create({ data: { serviceRecordId: job.id, name: 'Oil', quantity: 2 } })

    await actions.cancelInspectionBooking(token)

    expect(await db.payment.count({ where: { serviceRecordId: job.id } })).toBe(1)
    expect(await db.servicePart.count({ where: { serviceRecordId: job.id } })).toBe(1)
  })

  it('leaves a job somebody has started exactly where it is', async () => {
    const { token, job } = await booked()
    await db.serviceRecord.update({ where: { id: job.id }, data: { status: 'in-progress' } })

    expect(await actions.cancelInspectionBooking(token)).toEqual({ ok: false, reason: 'closed' })

    expect(await db.serviceRecord.findUnique({ where: { id: job.id } })).toMatchObject({
      status: 'in-progress',
      startDateTime: job.startDateTime,
    })
    // The customer still sees it, and nobody was told it was cancelled.
    expect(await actions.getBookingPage(token)).toMatchObject({
      state: 'booked',
      booking: { canCancel: false },
    })
    expect(
      await db.notification.count({ where: { type: 'online_booking_cancelled', organizationId } })
    ).toBe(0)
  })

  it('waits for a deposit being written, and keeps the job it lands on', async () => {
    const { token, job } = await booked()
    let cancelling: Promise<unknown> = Promise.resolve()
    await db.$transaction(async (tx) => {
      await tx.payment.create({ data: { serviceRecordId: job.id, amount: 500, method: 'card' } })
      cancelling = actions.cancelInspectionBooking(token)
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    await cancelling

    expect(await db.payment.count({ where: { serviceRecordId: job.id } })).toBe(1)
  })

  it('refuses an answer in an own field once the job it is for has gone', async () => {
    const { job } = await booked()
    const field = await ownField()
    const { saveValidatedCustomFieldValues } = await import(
      '@/features/custom-fields/Actions/customFieldActions'
    )
    let saving: Promise<unknown> = Promise.resolve()
    await db.$transaction(async (tx) => {
      await tx.serviceRecord.delete({ where: { id: job.id } })
      saving = saveValidatedCustomFieldValues(job.id, 'service_record', { [field.id]: 'Hook 7' })
      await new Promise((resolve) => setTimeout(resolve, 300))
    })

    expect(await saving).toMatchObject({ success: false })
    expect(await db.customFieldValue.count({ where: { entityId: job.id } })).toBe(0)
  })

  it('cancels once when the button is pressed twice', async () => {
    const { token } = await booked()

    const results = await Promise.all([
      actions.cancelInspectionBooking(token),
      actions.cancelInspectionBooking(token),
    ])

    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(
      await db.notification.count({ where: { organizationId, type: 'online_booking_cancelled' } })
    ).toBe(1)
  })
})

describe('a requested time the workshop has acted on', () => {
  /** A customer's request, made a work order on a time of the desk's choosing. */
  async function converted() {
    await setting('inspectionReminders.bookingMode', 'request')
    const customer = await link()
    await actions.bookInspectionTime({
      token: customer.token,
      start: await firstStart(customer.token),
    })
    const request = await db.serviceRequest.findFirstOrThrow({ where: { organizationId } })
    // What createWorkOrderFromRequest leaves behind.
    const start = new Date((request.preferredDate as Date).getTime() + 2 * DAY)
    const job = await db.serviceRecord.create({
      data: {
        title: request.description,
        description: request.description,
        status: 'pending',
        organizationId,
        vehicleId: customer.vehicleId,
        workBayId,
        startDateTime: start,
        endDateTime: new Date(start.getTime() + 3_600_000),
        concerns: { create: { description: request.description } },
      },
    })
    await db.serviceRequest.update({
      where: { id: request.id },
      data: { status: 'converted', adminNotes: `Call first\nWork Order: ${job.id}` },
    })
    return { ...customer, request, job, start }
  }

  it("shows the job's own time, booked rather than waiting", async () => {
    const { token, start } = await converted()

    expect(await actions.getBookingPage(token)).toMatchObject({
      state: 'booked',
      booking: { start: start.toISOString(), pendingApproval: false },
    })
  })

  it('takes a dismissed request as no booking, so another time can be asked for', async () => {
    await setting('inspectionReminders.bookingMode', 'request')
    const { token } = await link()
    await actions.bookInspectionTime({ token, start: await firstStart(token) })
    await db.serviceRequest.updateMany({
      where: { organizationId },
      data: { status: 'dismissed' },
    })

    expect(await actions.getBookingPage(token)).toMatchObject({ state: 'open', booking: null })
    await actions.bookInspectionTime({ token, start: await firstStart(token) })
    expect(await db.serviceRequest.count({ where: { organizationId, status: 'pending' } })).toBe(1)
  })

  it('holds a requested time for its customer until it is dismissed or cancelled', async () => {
    await setting('inspectionReminders.bookingMode', 'request')
    const [first, second] = [await link(), await link()]
    const start = await firstStart(first.token)
    expect(await actions.bookInspectionTime({ token: first.token, start })).toEqual({ ok: true })

    // The only bay: the other customer is not offered it, and cannot take it.
    expect(await firstStart(second.token)).not.toBe(start)
    expect(await actions.bookInspectionTime({ token: second.token, start })).toEqual({
      ok: false,
      reason: 'taken',
    })

    await actions.cancelInspectionBooking(first.token)
    expect(await firstStart(second.token)).toBe(start)

    await actions.bookInspectionTime({ token: first.token, start })
    await db.serviceRequest.updateMany({
      where: { organizationId, status: 'pending' },
      data: { status: 'dismissed' },
    })
    expect(await actions.bookInspectionTime({ token: second.token, start })).toEqual({ ok: true })
  })

  it('keeps a job with work on it, and the request as converted, when it is cancelled', async () => {
    const { token, job, request } = await converted()
    await db.servicePart.create({ data: { serviceRecordId: job.id, name: 'Oil', quantity: 2 } })

    await actions.cancelInspectionBooking(token)

    expect(await db.serviceRecord.findUnique({ where: { id: job.id } })).toMatchObject({
      startDateTime: null,
    })
    expect(await db.serviceRequest.findUnique({ where: { id: request.id } })).toMatchObject({
      status: 'converted',
      adminNotes: `Call first\nWork Order: ${job.id}`,
    })
    expect(await lastNotice()).toMatchObject({ entityType: 'service_record', entityId: job.id })
    expect(await actions.getBookingPage(token)).toMatchObject({ state: 'open', booking: null })
  })

  it("keeps a job whose request the workshop has confirmed in the customer's own words", async () => {
    const { token, job } = await converted()
    await db.serviceConcern.updateMany({
      where: { serviceRecordId: job.id },
      data: { confirmedAt: new Date(), confirmedById: userId },
    })

    await actions.cancelInspectionBooking(token)

    expect(await db.serviceRecord.findUnique({ where: { id: job.id } })).toMatchObject({
      startDateTime: null,
    })
  })

  it("deletes a job holding only the customer's own words, and its link on the request", async () => {
    const { token, job, request } = await converted()

    await actions.cancelInspectionBooking(token)

    expect(await db.serviceRecord.findUnique({ where: { id: job.id } })).toBeNull()
    expect(await db.serviceRequest.findUnique({ where: { id: request.id } })).toMatchObject({
      status: 'converted',
      adminNotes: 'Call first',
    })
  })
})
