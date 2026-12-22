/**
 * Shelves of the tire hotel, on a real PostgreSQL (`npm run
 * test:db` with E2E_DATABASE_URL set).
 *
 * A shelf holds what it holds, also when two people put tires on it in the
 * same second; that rests on a lock the unit tests cannot show.
 *
 * It makes one person and one workshop of its own and removes them again; it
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
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: async () => ({ user: { id: session.userId }, session: {} }),
  getCachedMembership: async () => ({ organizationId: session.organizationId, role: 'owner' }),
}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  // Whoever is signed in reads the app in English.
  cookies: async () => ({ get: () => ({ value: 'en' }) }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/features/tire-hotel/Lib/tireHotelSettings', () => ({ requireTireHotel: vi.fn() }))

const stamp = randomUUID().slice(0, 8)

let db: typeof import('@/lib/db')['db']
let sets: typeof import('@/features/tire-hotel/Actions/tireSetActions')
let warehouseId = ''

async function makeShelf(code: string, capacity: number) {
  const shelf = await db.tireLocation.create({
    data: { code, capacity, warehouseId, organizationId: session.organizationId },
  })
  return shelf.id
}

async function storeSet(locationId: string, quantity = 4) {
  const set = await db.tireSet.create({
    data: {
      season: 'winter',
      size: '205/55R16',
      quantity,
      locationId,
      status: 'stored',
      ...session,
    },
  })
  return set.id
}

const onShelf = async (locationId: string) =>
  (await db.tireSet.findMany({ where: { locationId, status: 'stored' } })).reduce(
    (sum, set) => sum + set.quantity,
    0
  )

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  sets = await import('@/features/tire-hotel/Actions/tireSetActions')
  const user = await db.user.create({
    data: { name: `Tires ${stamp}`, email: `tires-${stamp}@example.com` },
  })
  session.userId = user.id
  session.organizationId = (await db.organization.create({ data: { name: `Tires ${stamp}` } })).id
  const warehouse = await db.tireWarehouse.create({
    data: { name: 'Main', ...session },
  })
  warehouseId = warehouse.id
})

beforeEach(async () => {
  const where = { organizationId: session.organizationId }
  await db.tireSet.deleteMany({ where })
  await db.tireLocation.deleteMany({ where })
  await db.quote.deleteMany({ where })
  await db.appSetting.deleteMany({ where })
})

afterAll(async () => {
  if (session.organizationId) {
    await db.organization.delete({ where: { id: session.organizationId } })
  }
  if (session.userId) await db.user.delete({ where: { id: session.userId } })
  await db.$disconnect()
})

describe('room on a shelf', () => {
  it('is counted with the whole set when a stored set grows', async () => {
    const shelf = await makeShelf('A1', 8)
    const set = await storeSet(shelf)
    await storeSet(shelf)

    expect(await sets.updateTireSet({ id: set, quantity: 8 })).toMatchObject({
      success: false,
      error: expect.stringContaining('A1 has room for 4 more tire(s), but this set has 8'),
    })
    expect(await onShelf(shelf)).toBe(8)
  })

  it('lets a set grow into the room that is left', async () => {
    const shelf = await makeShelf('A2', 8)
    const set = await storeSet(shelf)
    expect(await sets.updateTireSet({ id: set, quantity: 8 })).toMatchObject({ success: true })
    expect(await onShelf(shelf)).toBe(8)
  })

  it('goes to one of several sets moved there at the same time', async () => {
    const full = await makeShelf('B1', 40)
    const free = await makeShelf('B2', 4)
    const waiting = await Promise.all(Array.from({ length: 5 }, () => storeSet(full)))

    const moves = await Promise.all(
      waiting.map((id) => sets.relocateTireSet({ id, toLocationId: free }))
    )

    expect(moves.filter((move) => move.success)).toHaveLength(1)
    expect(await onShelf(free)).toBe(4)
  })

  it('lets two sets swap shelves at the same time', async () => {
    for (let round = 0; round < 5; round++) {
      const left = await makeShelf(`L${round}`, 8)
      const right = await makeShelf(`R${round}`, 8)
      const [one, two] = [await storeSet(left), await storeSet(right)]
      const moves = await Promise.all([
        sets.relocateTireSet({ id: one, toLocationId: right }),
        sets.relocateTireSet({ id: two, toLocationId: left }),
      ])
      expect(moves.map((move) => move.success)).toEqual([true, true])
    }
  })
})
