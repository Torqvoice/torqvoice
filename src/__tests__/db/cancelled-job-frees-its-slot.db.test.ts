/**
 * A cancelled job no longer takes up its technician or its bay, on a real
 * PostgreSQL (`npm run test:db` with E2E_DATABASE_URL set).
 *
 * Its booked time went on counting: the desk was warned about a clash with
 * work nobody was going to do, and online booking did not offer the hour.
 *
 * It makes one workshop of its own and removes it again.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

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
const start = new Date('2026-11-10T09:00:00.000Z')
const end = new Date('2026-11-10T11:00:00.000Z')
let db: typeof import('@/lib/db')['db']
let checkSlot: typeof import('@/features/workboard/Lib/slotCheck')['checkSlot']
let organizationId = ''
let technicianId = ''

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ checkSlot } = await import('@/features/workboard/Lib/slotCheck'))
  organizationId = (await db.organization.create({ data: { name: `Slot ${stamp}` } })).id
  technicianId = (await db.technician.create({ data: { name: 'Anna', organizationId } })).id
})

afterAll(async () => {
  await db.serviceRecord.deleteMany({ where: { organizationId } })
  await db.technician.deleteMany({ where: { organizationId } })
  await db.organization.delete({ where: { id: organizationId } })
  await db.$disconnect()
})

describe('the hours of a job', () => {
  it('are free again once the job is cancelled', async () => {
    const job = await db.serviceRecord.create({
      data: {
        title: 'Brakes',
        organizationId,
        technicianId,
        status: 'pending',
        startDateTime: start,
        endDateTime: end,
      },
    })
    const clashes = async () =>
      (await checkSlot(organizationId, { start, end, technicianId })).conflicts.map((c) => c.id)
    expect(await clashes()).toEqual([job.id])

    await db.serviceRecord.update({ where: { id: job.id }, data: { status: 'cancelled' } })
    expect(await clashes()).toEqual([])
  })
})
