/**
 * Recurring invoices and job numbers when two things happen at once, on a
 * real PostgreSQL (`npm run test:db` with E2E_DATABASE_URL set).
 *
 * One period of a template is billed once, however many runs find it due, and
 * two jobs opened at the same moment get two numbers. Both rest on locks the
 * database takes, which mocks of it cannot show.
 *
 * It makes one person and two workshops of its own and removes them again; it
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

const session = vi.hoisted(() => ({ userId: '', organizationId: '' }))
const cron = vi.hoisted(() => ({ tick: () => Promise.resolve() }))
const jobWrite = vi.hoisted(() => ({ fails: false }))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: async () => ({ user: { id: session.userId }, session: {} }),
  getCachedMembership: async () => ({ organizationId: session.organizationId, role: 'owner' }),
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/features/inventory/Lib/onInventoryChanged', () => ({ onInventoryChanged: vi.fn() }))
// The hourly run, started by hand instead of by the clock.
vi.mock('cron', () => ({
  CronJob: class {
    constructor(_time: string, onTick: () => Promise<void>) {
      cron.tick = onTick
    }
    start = vi.fn()
  },
}))

// The last write of a job that takes "Next invoice number", made to fail on demand.
vi.mock('@/lib/job-number', async (original) => {
  const actual = await original<typeof import('@/lib/job-number')>()
  return {
    ...actual,
    clearNextNumberSetting: (...args: Parameters<typeof actual.clearNextNumberSetting>) => {
      if (jobWrite.fails) throw new Error('The database went away')
      return actual.clearNextNumberSetting(...args)
    },
  }
})

const stamp = randomUUID().slice(0, 8)
const DUE = new Date(Date.now() - 60_000)

let db: typeof import('@/lib/db')['db']
let processNow: typeof import('@/features/billing/Actions/recurringInvoiceActions')['processRecurringInvoices']
let toggle: typeof import('@/features/billing/Actions/recurringInvoiceActions')['toggleRecurringInvoice']
let retotal: typeof import('@/features/vehicles/Lib/retotalServiceRecord')['retotalServiceRecord']
let createDraftRecord: typeof import('@/features/vehicles/Lib/createDraftRecord')['createDraftRecord']
let createServiceRecord: typeof import('@/features/vehicles/Actions/serviceActions')['createServiceRecord']
let convertQuote: typeof import('@/features/quotes/Actions/quoteActions')['convertQuoteToServiceRecord']
let organizationId = ''
let otherOrganizationId = ''
let userId = ''
let vehicleId = ''

const makeTemplate = (data: Record<string, unknown> = {}) =>
  db.recurringInvoice.create({
    data: {
      title: 'Fleet agreement',
      frequency: 'monthly',
      nextRunDate: DUE,
      cost: 500,
      taxRate: 25,
      vehicleId,
      ...data,
    },
  })
const jobs = () =>
  db.serviceRecord.findMany({
    where: { organizationId },
    include: { laborItems: true, partItems: true },
  })
const draft = () =>
  createDraftRecord(
    { organizationId, userId },
    {
      vehicleId,
      customerId: null,
      customerExempt: false,
      title: 'Drop-in',
    }
  )

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ processRecurringInvoices: processNow, toggleRecurringInvoice: toggle } = await import(
    '@/features/billing/Actions/recurringInvoiceActions'
  ))
  ;({ retotalServiceRecord: retotal } = await import(
    '@/features/vehicles/Lib/retotalServiceRecord'
  ))
  ;({ createDraftRecord } = await import('@/features/vehicles/Lib/createDraftRecord'))
  ;({ createServiceRecord } = await import('@/features/vehicles/Actions/serviceActions'))
  ;({ convertQuoteToServiceRecord: convertQuote } = await import(
    '@/features/quotes/Actions/quoteActions'
  ))
  const { processRecurringInvoices: startHourlyRun } = await import('@/lib/cron/recurring-invoices')
  startHourlyRun()

  const user = await db.user.create({
    data: { name: `Recurring ${stamp}`, email: `recurring-${stamp}@example.com` },
  })
  userId = user.id
  organizationId = (await db.organization.create({ data: { name: `Recurring ${stamp}` } })).id
  otherOrganizationId = (await db.organization.create({ data: { name: `Other ${stamp}` } })).id
  Object.assign(session, { userId, organizationId })
  vehicleId = (
    await db.vehicle.create({
      data: { make: 'Volvo', model: 'V70', year: 2014, userId, organizationId },
    })
  ).id
})

beforeEach(async () => {
  const both = { organizationId: { in: [organizationId, otherOrganizationId] } }
  await db.quote.deleteMany({ where: both })
  await db.serviceRecord.deleteMany({ where: both })
  await db.appSetting.deleteMany({ where: both })
  await db.recurringInvoice.deleteMany({ where: { vehicleId } })
})

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: [organizationId, otherOrganizationId] } } })
  if (userId) await db.user.delete({ where: { id: userId } })
  await db.$disconnect()
})

describe('a recurring invoice with a base cost', () => {
  it.each([
    ['the hourly run', () => cron.tick()],
    ['Process now', () => processNow()],
  ])('keeps the base cost when the job from %s is edited', async (_name, run) => {
    await makeTemplate()
    await run()

    const [job] = await jobs()
    expect(job).toMatchObject({ subtotal: 500, taxAmount: 125, totalAmount: 625 })

    await db.servicePart.create({
      data: { name: 'Wiper', quantity: 1, unitPrice: 50, total: 50, serviceRecordId: job.id },
    })
    await retotal(job.id)

    expect((await jobs())[0]).toMatchObject({ subtotal: 550, totalAmount: 687.5 })
  })
})

describe('one period of a template', () => {
  it('is billed once when Process now overlaps the hourly run and itself', async () => {
    const template = await makeTemplate()

    await Promise.all([cron.tick(), processNow(), processNow()])

    expect(await jobs()).toHaveLength(1)
    expect(
      await db.recurringInvoice.findUniqueOrThrow({ where: { id: template.id } })
    ).toMatchObject({ runCount: 1 })
  })

  it('is not put back by a resume that read the template before it was billed', async () => {
    const paused = await makeTemplate({ isActive: false, nextRunDate: new Date() })
    const { recurringInvoice } = db
    // The second click reads the template, and only then is it resumed and billed.
    const findFirst = vi.spyOn(recurringInvoice, 'findFirst').mockImplementationOnce((async () => {
      const row = await recurringInvoice.findUnique({ where: { id: paused.id } })
      expect(await toggle(paused.id)).toMatchObject({ success: true })
      expect(await processNow()).toMatchObject({ data: { processed: 1 } })
      return row
    }) as never)
    await toggle(paused.id)
    findFirst.mockRestore()

    await processNow()
    expect(await jobs()).toHaveLength(1)
  })

  it('stays due when the job could not be written', async () => {
    const template = await makeTemplate()
    await db.appSetting.create({
      data: { organizationId, userId, key: 'workshop.invoiceStartNumber', value: '5000' },
    })

    jobWrite.fails = true
    await cron.tick()
    jobWrite.fails = false

    expect(await jobs()).toHaveLength(0)
    expect(
      await db.recurringInvoice.findUniqueOrThrow({ where: { id: template.id } })
    ).toMatchObject({ runCount: 0, nextRunDate: DUE, isActive: true })

    await cron.tick()
    expect(await jobs()).toHaveLength(1)
  })
})

describe('jobs opened at the same moment', () => {
  const numbers = async () => (await jobs()).map((job) => job.invoiceNumber).sort()
  const running = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => `WO-${from + i}`)

  beforeEach(async () => {
    await db.appSetting.create({
      data: { organizationId, userId, key: 'workshop.invoicePrefix', value: 'WO-' },
    })
  })

  it('get a number each, more of them than the pool has connections', async () => {
    await Promise.all(Array.from({ length: 15 }, () => draft()))
    expect(await numbers()).toEqual(running(1001, 15))
  })

  it('get a number each whichever way they are opened', async () => {
    const quote = await db.quote.create({
      data: { title: 'Brakes', quoteNumber: 'QT-1', status: 'accepted', organizationId, userId },
    })
    await makeTemplate()

    const [created, converted] = await Promise.all([
      createServiceRecord({
        title: 'Oil change',
        vehicleId,
        serviceDate: '2026-11-13',
        laborItems: [{ description: 'Labor', hours: 1, rate: 100, total: 100 }],
      }),
      convertQuote(quote.id, vehicleId),
      draft(),
      processNow(),
    ])

    expect(created).toMatchObject({ success: true })
    expect(converted).toMatchObject({ success: true })
    expect(await numbers()).toEqual(running(1001, 4))
  })

  it('get a number each when they come from quotes with equipment', async () => {
    const type = await db.equipmentType.create({ data: { name: 'Tail lift', organizationId } })
    try {
      const quotes = await db.quote.createManyAndReturn({
        data: Array.from({ length: 12 }, (_, i) => ({
          title: 'Tail lift service',
          quoteNumber: `QT-${i}`,
          status: 'accepted',
          vehicleId,
          organizationId,
          userId,
        })),
      })
      const results = await Promise.all(quotes.map((quote) => convertQuote(quote.id, vehicleId)))
      expect(results.map((result) => result.error)).toEqual(quotes.map(() => undefined))
      expect(await numbers()).toEqual(running(1001, 12))
    } finally {
      await db.equipmentType.delete({ where: { id: type.id } })
    }
  })

  it('use "Next invoice number" once between them', async () => {
    await db.appSetting.create({
      data: { organizationId, userId, key: 'workshop.invoiceStartNumber', value: '5000' },
    })
    await Promise.all([draft(), draft(), draft()])
    expect(await numbers()).toEqual(running(5000, 3))
  })

  it('do not wait for another workshop', async () => {
    const { takeJobNumber } = await import('@/lib/job-number')
    await db.$transaction(async (tx) => {
      await takeJobNumber(tx, {
        organizationId: otherOrganizationId,
        settings: {},
        timeZone: 'UTC',
      })
      // Opened and saved while the other workshop is still writing its job.
      await draft()
    })
    expect(await numbers()).toEqual(['WO-1001'])
  })
})
