/**
 * "Retry failed" on an inspection reminder campaign, on a real PostgreSQL
 * (`npm run test:db` with E2E_DATABASE_URL set).
 *
 * A message carries the failed mark from the moment it is taken for sending
 * until it has gone, so a retry pressed in between put it back in the queue
 * and the customer got it twice. Which rows are left alone turns on how the
 * database compares empty columns, which mocks of it cannot show.
 *
 * It makes one person and one workshop of its own and removes them again; it
 * empties nothing.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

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
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: async () => ({ user: { id: session.userId }, session: {} }),
  getCachedMembership: async () => ({ organizationId: session.organizationId, role: 'owner' }),
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const stamp = randomUUID().slice(0, 8)
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)

let db: typeof import('@/lib/db')['db']
let actions: typeof import('@/features/inspection-reminders/Actions/inspectionReminderActions')
let interrupted = ''
let campaignId = ''

/** One reminder of the campaign, with its message in the given state. */
async function reminder(message: {
  status: string
  errorMessage?: string | null
  lastRunAt?: Date | null
}) {
  const { userId, organizationId } = session
  const customer = await db.customer.create({
    data: { name: 'Kari Nordmann', userId, organizationId },
  })
  const vehicle = await db.vehicle.create({
    data: {
      make: 'Volvo',
      model: 'V90',
      year: 2019,
      userId,
      organizationId,
      customerId: customer.id,
    },
  })
  const { id } = await db.scheduledMessage.create({
    data: {
      channel: 'email',
      body: 'Time for an inspection',
      sendAt: ago(60),
      organizationId,
      createdById: userId,
      ...message,
    },
  })
  await db.inspectionReminderSend.create({
    data: {
      campaignId,
      organizationId,
      vehicleId: vehicle.id,
      customerId: customer.id,
      dueAt: new Date('2027-03-01T00:00:00Z'),
      channel: 'email',
      recipient: 'kari@example.com',
      token: randomUUID(),
      expiresAt: new Date('2027-03-01T00:00:00Z'),
      scheduledMessageId: id,
    },
  })
  return async () => (await db.scheduledMessage.findUniqueOrThrow({ where: { id } })).status
}

describe.skipIf(!url)('Retry failed on a campaign', () => {
  beforeAll(async () => {
    db = (await import('@/lib/db')).db
    actions = await import('@/features/inspection-reminders/Actions/inspectionReminderActions')
    interrupted = (await import('@/features/scheduled-messages/Lib/claimScheduledMessage'))
      .SEND_INTERRUPTED
    const user = await db.user.create({
      data: { name: 'Ola Nordmann', email: `retry-${stamp}@example.com` },
    })
    const organization = await db.organization.create({ data: { name: `Retry ${stamp}` } })
    session.userId = user.id
    session.organizationId = organization.id
    const campaign = await db.inspectionReminderCampaign.create({
      data: {
        organizationId: organization.id,
        createdById: user.id,
        idempotencyToken: randomUUID(),
        windowDays: 30,
        channel: 'email',
        body: 'Time for an inspection',
      },
    })
    campaignId = campaign.id
  })

  afterAll(async () => {
    if (session.organizationId) {
      await db.organization.delete({ where: { id: session.organizationId } })
    }
    if (session.userId) await db.user.delete({ where: { id: session.userId } })
    await db.$disconnect()
  })

  it('queues what failed again, and leaves what is going out alone', async () => {
    const refused = await reminder({
      status: 'failed',
      errorMessage: 'The address was refused',
      lastRunAt: ago(1),
    })
    const unexplained = await reminder({ status: 'failed' })
    const goingOut = await reminder({
      status: 'failed',
      errorMessage: interrupted,
      lastRunAt: ago(1),
    })
    const leftBehind = await reminder({
      status: 'failed',
      errorMessage: interrupted,
      lastRunAt: ago(30),
    })
    const sent = await reminder({ status: 'sent', lastRunAt: ago(1) })

    // The one going out is not counted as failed either.
    const list = await actions.listInspectionReminderCampaigns()
    expect(list.data).toMatchObject([{ sent: 1, failed: 3 }])
    const page = await actions.getInspectionReminderCampaign(campaignId)
    expect(page.data?.sends.filter((s) => s.scheduledMessage?.status === 'failed')).toHaveLength(3)

    expect(await actions.retryFailedInspectionReminders(campaignId)).toMatchObject({
      success: true,
      data: { retried: 3 },
    })
    expect(await Promise.all([refused(), unexplained(), leftBehind()])).toEqual([
      'scheduled',
      'scheduled',
      'scheduled',
    ])
    expect(await goingOut()).toBe('failed')
    expect(await sent()).toBe('sent')
  })
})
