/**
 * One person, one running clock, on a real PostgreSQL (`npm run test:db` with
 * E2E_DATABASE_URL set).
 *
 * Two starts in the same moment, a phone sending again on a bad signal or a
 * phone and a browser together, each saw no clock running and both started
 * one: every minute after that was on the timesheet twice.
 *
 * It makes one workshop of its own and removes it again.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const url = process.env.E2E_DATABASE_URL ?? ''
const databaseName = url.split('/').pop()?.split('?')[0]?.toLowerCase() ?? ''
if (url && !/test|e2e/.test(databaseName)) {
  throw new Error(
    `Refusing to use database "${databaseName}": its name must say test or e2e, like the rest of this suite.`
  )
}

// Set before the app's modules load, so the client connects to the test database.
process.env.DATABASE_URL = url

const stamp = randomUUID().slice(0, 8)
let db: typeof import('@/lib/db')['db']
let startEntry: typeof import('@/features/time-tracking/Lib/timeEntries')['startEntry']
let organizationId = ''
let userId = ''
let technicianId = ''
const jobs: string[] = []

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ startEntry } = await import('@/features/time-tracking/Lib/timeEntries'))
  const user = await db.user.create({
    data: { name: `Clock ${stamp}`, email: `clock-${stamp}@example.com` },
  })
  userId = user.id
  organizationId = (await db.organization.create({ data: { name: `Clock ${stamp}` } })).id
  technicianId = (
    await db.technician.create({
      data: { name: 'Anna', organizationId, userId },
      select: { id: true },
    })
  ).id
  for (const title of ['Brakes', 'Clutch']) {
    const job = await db.serviceRecord.create({
      data: { title, organizationId, status: 'in-progress' },
    })
    jobs.push(job.id)
  }
})

beforeEach(async () => {
  // Open connections first: starts waiting for one would take turns by luck.
  await Promise.all(
    Array.from({ length: 8 }, () => db.$queryRaw`SELECT 1 AS open FROM pg_sleep(0.02)`)
  )
  await db.timeEntry.deleteMany({ where: { organizationId } })
})

afterAll(async () => {
  if (organizationId) await db.organization.deleteMany({ where: { id: organizationId } })
  if (userId) await db.user.deleteMany({ where: { id: userId } })
})

const start = (serviceRecordId: string) =>
  startEntry({
    organizationId,
    technicianId,
    technicianIds: [technicianId],
    serviceRecordId,
    userId,
  })
const running = () => db.timeEntry.count({ where: { organizationId, technicianId, endedAt: null } })

describe('starting a clock twice in the same moment', () => {
  it('leaves one clock when the same tap arrives five times', async () => {
    await Promise.all([1, 2, 3, 4, 5].map(() => start(jobs[0])))
    expect(await running()).toBe(1)
    expect(await db.timeEntry.count({ where: { organizationId } })).toBe(1)
  })

  it('leaves one clock when two jobs are started at once', async () => {
    await Promise.all([start(jobs[0]), start(jobs[1])])
    expect(await running()).toBe(1)
  })
})
