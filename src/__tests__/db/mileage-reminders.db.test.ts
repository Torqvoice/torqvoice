/**
 * Reminders set for a mileage, on a real PostgreSQL (`npm run test:db`): the
 * ones whose vehicle has driven that far are found, for the alerts, the
 * sidebar and the dashboard, and never another workshop's.
 *
 * It makes one person and two workshops of its own and removes them again.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'

const url = process.env.E2E_DATABASE_URL ?? ''
const databaseName = url.split('/').pop()?.split('?')[0]?.toLowerCase() ?? ''
if (url && !/test|e2e/.test(databaseName)) {
  throw new Error(
    `Refusing to use database "${databaseName}": its name must say test or e2e, like the rest of this suite.`
  )
}
process.env.DATABASE_URL = url

const stamp = randomUUID().slice(0, 8)
let db: typeof import('@/lib/db')['db']
let find: typeof import('@/features/vehicles/Lib/mileageReminders.server')['mileageReachedReminderIds']
let userId = ''
const orgs: string[] = []

const REMINDERS = [
  { title: 'reached', dueMileage: 40_000 },
  { title: 'exactly', dueMileage: 45_000 },
  { title: 'not yet', dueMileage: 45_001 },
  { title: 'no mileage', dueMileage: null },
  { title: 'done', dueMileage: 40_000, isCompleted: true },
  { title: 'told', dueMileage: 40_000, notifiedAt: new Date() },
  { title: 'quiet', dueMileage: 40_000, notifyInApp: false, notifyEmail: false },
]

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ mileageReachedReminderIds: find } = await import(
    '@/features/vehicles/Lib/mileageReminders.server'
  ))
  const user = await db.user.create({
    data: { name: `Mileage ${stamp}`, email: `mileage-${stamp}@example.com` },
  })
  userId = user.id
  for (const name of ['here', 'other']) {
    const org = await db.organization.create({ data: { name: `Mileage ${name} ${stamp}` } })
    orgs.push(org.id)
    const vehicle = await db.vehicle.create({
      data: {
        organizationId: org.id,
        userId,
        make: 'Volvo',
        model: 'V70',
        year: 2012,
        mileage: 45_000,
      },
    })
    for (const reminder of REMINDERS) {
      await db.reminder.create({
        data: { ...reminder, organizationId: org.id, vehicleId: vehicle.id },
      })
    }
  }
})

afterAll(async () => {
  if (!db) return
  await db.vehicle.deleteMany({ where: { organizationId: { in: orgs } } })
  await db.organization.deleteMany({ where: { id: { in: orgs } } })
  await db.user.deleteMany({ where: { id: userId } })
})

const titles = async (ids: string[], organizationId: string) =>
  (await db.reminder.findMany({ where: { id: { in: ids }, organizationId } }))
    .map((r) => r.title)
    .sort()

it('finds the open reminders whose vehicle has driven that far, in this workshop only', async () => {
  const ids = await find({ organizationId: orgs[0] })
  expect(await titles(ids, orgs[0])).toEqual(['exactly', 'quiet', 'reached', 'told'])
  expect(await titles(ids, orgs[1])).toEqual([])
})

it('finds the ones still to be told about, in every workshop', async () => {
  const ids = await find({ toNotify: true, take: 10_000 })
  for (const org of orgs) expect(await titles(ids, org)).toEqual(['exactly', 'reached'])
})

it('tells nobody about a vehicle put in the archive', async () => {
  const where = { organizationId: orgs[1] }
  await db.vehicle.updateMany({ where, data: { isArchived: true } })
  const ids = await find({ toNotify: true, take: 10_000 })
  await db.vehicle.updateMany({ where, data: { isArchived: false } })
  expect(await titles(ids, orgs[0])).toEqual(['exactly', 'reached'])
  expect(await titles(ids, orgs[1])).toEqual([])
})
