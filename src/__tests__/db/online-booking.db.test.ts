/**
 * Booking and cancelling from a reminder link, on a real PostgreSQL
 * (`npm run test:db` with E2E_DATABASE_URL set).
 *
 * The unit tests mock the database, so they cannot show what these do: that
 * the job a customer books is written like any other (number, tax, shop fee,
 * warranty), and that two customers who tap the same time together cannot both
 * have it.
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

beforeEach(async () => {
  organizationId = (await db.organization.create({ data: { name: `Online ${stamp}` } })).id
  workshops.push(organizationId)
  for (const [key, value] of Object.entries(SETTINGS)) await setting(key, value)
  workBayId = (await db.workBay.create({ data: { name: 'Bay 1', organizationId } })).id
})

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
  await actions.confirmBooking({ token: customer.token, start })
  const job = await db.serviceRecord.findFirstOrThrow({
    where: { organizationId, vehicleId: customer.vehicleId },
  })
  return { ...customer, start, job }
}

const events = (entityId: string) =>
  db.auditLog
    .findMany({ where: { organizationId, entityId }, orderBy: { timestamp: 'asc' } })
    .then((rows) => rows.map((row) => row.action))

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
    await actions.confirmBooking({ token, start: await firstStart(token) })

    const job = await db.serviceRecord.findFirstOrThrow({ where: { vehicleId } })
    expect(job).toMatchObject({ taxRate: 0, taxAmount: 0, totalAmount: 40 })
  })

  it('is booked even when whoever sent the reminder has left', async () => {
    const { token, vehicleId } = await link({ sentBy: 'gone' })
    await actions.confirmBooking({ token, start: await firstStart(token) })

    expect(await db.serviceRecord.count({ where: { vehicleId, status: 'scheduled' } })).toBe(1)
  })
})

describe('two bookings that arrive together', () => {
  it('gives the one free bay to one of two customers', async () => {
    const [one, two] = [await link(), await link()]
    const start = await firstStart(one.token)

    const results = await Promise.allSettled([
      actions.confirmBooking({ token: one.token, start }),
      actions.confirmBooking({ token: two.token, start }),
    ])

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { message: expect.stringContaining('just taken') },
    })
    expect(await db.serviceRecord.count({ where: { organizationId } })).toBe(1)
  })

  it('books a double tap once, even with another bay free', async () => {
    await db.workBay.create({ data: { name: 'Bay 2', organizationId } })
    const { token } = await link()
    const start = await firstStart(token)

    const results = await Promise.allSettled([
      actions.confirmBooking({ token, start }),
      actions.confirmBooking({ token, start }),
    ])

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await db.serviceRecord.count({ where: { organizationId } })).toBe(1)
    expect(await db.scheduledMessage.count({ where: { organizationId } })).toBe(1)
  })

  it('asks for a double tap once when the workshop approves first', async () => {
    await setting('inspectionReminders.bookingMode', 'request')
    const { token } = await link()
    const start = await firstStart(token)

    await Promise.allSettled([
      actions.confirmBooking({ token, start }),
      actions.confirmBooking({ token, start }),
    ])

    expect(await db.serviceRequest.count({ where: { organizationId } })).toBe(1)
  })
})
