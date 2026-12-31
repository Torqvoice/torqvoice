/**
 * Shelves and quotes of the tire hotel, on a real PostgreSQL (`npm run
 * test:db` with E2E_DATABASE_URL set).
 *
 * A shelf holds what it holds, also when two people put tires on it in the
 * same second; that rests on a lock the unit tests cannot show. And a quote
 * raised from a stored set has to come out like any other quote.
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
let jobs: typeof import('@/features/tire-hotel/Actions/tireJobActions')
let treatments: typeof import('@/features/tire-hotel/Actions/treatmentActions')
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

const setting = (key: string, value: string) => ({ key, value, ...session })

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  sets = await import('@/features/tire-hotel/Actions/tireSetActions')
  jobs = await import('@/features/tire-hotel/Actions/tireJobActions')
  treatments = await import('@/features/tire-hotel/Actions/treatmentActions')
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

  it('is counted where the set is, when it grows while it is being moved', async () => {
    const big = await makeShelf('D1', 40)
    const small = await makeShelf('D2', 4)
    const set = await storeSet(big)

    let grown: ReturnType<typeof sets.updateTireSet> | undefined
    await db.$transaction(async (tx) => {
      await tx.tireSet.update({ where: { id: set }, data: { locationId: small } })
      grown = sets.updateTireSet({ id: set, quantity: 8 })
      await vi.waitFor(async () => {
        const waiting = await db.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`
        expect(waiting).toHaveLength(1)
      }, 3000)
    })

    expect(await grown).toMatchObject({
      success: false,
      error: expect.stringContaining('D2 has room for 4 more tire(s), but this set has 8'),
    })
    expect(await onShelf(small)).toBe(4)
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

describe('a quote raised from a stored set', () => {
  it('has no last day in a workshop whose quotes have none, and carries the shop fee', async () => {
    await db.appSetting.createMany({
      data: [
        setting('workshop.quoteValidDays', '0'),
        setting('invoice.shopFeeEnabled', 'true'),
        setting('invoice.shopFeeMode', 'flat'),
        setting('invoice.shopFeeAmount', '150'),
        setting('workshop.defaultTaxRate', '25'),
        setting('workshop.taxEnabled', 'true'),
      ],
    })
    const set = await storeSet(await makeShelf('C1', 8))

    const result = await jobs.createQuoteFromTireSet({
      tireSetId: set,
      unitPrice: 1000,
      includeStorage: true,
      storageAmount: 600,
    })

    expect(result).toMatchObject({ success: true, data: { tireSetId: set } })
    const quote = await db.quote.findUniqueOrThrow({
      where: { id: result.data?.id },
      include: { partItems: true, laborItems: { orderBy: { sortOrder: 'asc' } } },
    })
    expect(quote.validUntil).toBeNull()
    expect(quote.tireSetId).toBe(set)
    expect(quote.partItems).toMatchObject([{ quantity: 4, unitPrice: 1000, total: 4000 }])
    expect(quote.laborItems).toMatchObject([
      { pricingType: 'service', total: 600 },
      { pricingType: 'shopFee', total: 150 },
    ])
    expect(quote).toMatchObject({ subtotal: 4750, taxAmount: 1187.5, totalAmount: 5937.5 })
  })

  it('is written in the workshop’s language, not that of whoever raises it', async () => {
    await db.appSetting.createMany({ data: [setting('workshop.locale', 'nb')] })
    const set = await storeSet(await makeShelf('C2', 8))

    const result = await jobs.createQuoteFromTireSet({
      tireSetId: set,
      includeStorage: true,
      storageAmount: 600,
      storageFrom: '2026-10-15',
    })

    const quote = await db.quote.findUniqueOrThrow({
      where: { id: result.data?.id },
      include: { laborItems: true },
    })
    expect(quote.title).toMatch(/vinterdekk/i)
    // The day typed in the dialog is that day, whatever the zone.
    expect(quote.laborItems[0].description).toBe('Dekklagring · 205/55R16 · 4 stk · fra 2026-10-15')
  })
})

describe('a stocked tire', () => {
  // 1000.00 net and 7% purchase tax: already in the cost, so nothing adds it.
  const stocked = { unitCost: 1070, costTaxPercent: 7 }

  async function stockedTire() {
    return db.inventoryPart.create({
      data: { name: 'Winter 205/55R16', quantity: 40, ...stocked, sellPrice: 1500, ...session },
    })
  }

  it('goes on a quote, a new job and an open one at the cost it was stocked at', async () => {
    const tire = await stockedTire()
    const customer = await db.customer.create({ data: { name: 'Owner', ...session } })
    const vehicle = await db.vehicle.create({
      data: { make: 'Test', model: 'Car', year: 2020, customerId: customer.id, ...session },
    })
    const set = await storeSet(await makeShelf('E1', 8))
    await db.tireSet.update({
      where: { id: set },
      data: { vehicleId: vehicle.id, customerId: customer.id },
    })
    const input = { tireSetId: set, inventoryPartId: tire.id }
    const line = { ...stocked, unitPrice: 1500, quantity: 4, inventoryPartId: tire.id }

    const quote = await jobs.createQuoteFromTireSet(input)
    expect(quote).toMatchObject({ success: true })
    expect(await db.quotePart.findMany({ where: { quoteId: quote.data?.id } })).toMatchObject([
      line,
    ])

    const job = await jobs.createWorkOrderFromTireSet(input)
    expect(job).toMatchObject({ success: true })
    const serviceRecordId = job.data?.id as string
    expect(await db.servicePart.findMany({ where: { serviceRecordId } })).toMatchObject([line])

    const added = await jobs.addTireSetToWorkOrder({ ...input, serviceRecordId })
    expect(added).toMatchObject({ success: true })
    expect(await db.servicePart.findMany({ where: { serviceRecordId } })).toMatchObject([
      line,
      line,
    ])
    expect(await db.inventoryPart.findUniqueOrThrow({ where: { id: tire.id } })).toMatchObject(
      stocked
    )
  })

  it('without a sell price is offered and sold at its cost, not for nothing', async () => {
    const unpriced = await db.inventoryPart.create({
      data: { name: 'Budget 205/55R16', quantity: 8, unitCost: 700, sellPrice: 0, ...session },
    })
    const cheaper = await db.inventoryPart.create({
      data: { name: 'Value 205/55R16', quantity: 8, unitCost: 400, sellPrice: 600, ...session },
    })
    const set = await storeSet(await makeShelf('E2', 8))

    const draft = await jobs.getJobDraftForSet(set)
    const offered = draft.data?.matches.filter((m) => [unpriced.id, cheaper.id].includes(m.id))
    // The cheapest first is the one picked for you, so 0 must not win.
    expect(offered?.map((m) => [m.name, m.sellPrice])).toEqual([
      ['Value 205/55R16', 600],
      ['Budget 205/55R16', 700],
    ])
    const found = await jobs.searchTireStock({ tireSetId: set, query: 'budget' })
    expect(found.data).toMatchObject([{ id: unpriced.id, sellPrice: 700 }])

    const quote = await jobs.createQuoteFromTireSet({
      tireSetId: set,
      inventoryPartId: unpriced.id,
    })
    expect(await db.quotePart.findMany({ where: { quoteId: quote.data?.id } })).toMatchObject([
      { unitPrice: 700, total: 2800 },
    ])
  })

  it('is priced from cost plus markup in a workshop that prices its stock that way', async () => {
    await db.appSetting.createMany({
      data: [
        setting('parts.defaultMarkupPercent', '50'),
        setting('parts.markupAppliesToInventory', 'true'),
      ],
    })
    const tire = await db.inventoryPart.create({
      data: { name: 'Marked 205/55R16', quantity: 8, unitCost: 1000, sellPrice: 1200, ...session },
    })
    const set = await storeSet(await makeShelf('E3', 8))
    const quote = await jobs.createQuoteFromTireSet({ tireSetId: set, inventoryPartId: tire.id })
    expect(await db.quotePart.findMany({ where: { quoteId: quote.data?.id } })).toMatchObject([
      { unitPrice: 1500, markupPercent: 50 },
    ])
  })
})

describe('prep on a set that comes back for another season', () => {
  it('is billed for this season only', async () => {
    await db.appSetting.createMany({
      data: [setting('tireHotel.treatmentPrices', '{"wash_tires":150,"balance":400}')],
    })
    const shelf = await makeShelf('F1', 8)
    const stored = await sets.checkInTireSet({
      season: 'winter',
      quantity: 4,
      locationId: shelf,
      treatments: ['wash_tires', 'balance'],
    })
    const id = stored.data?.id as string
    await treatments.completeAllTreatments(id)
    const billed = async () =>
      (await jobs.getJobDraftForSet(id)).data?.prep.map((line) => line.type)
    // Done during this stay, so it goes on this bill.
    expect(await billed()).toEqual(['wash_tires', 'balance'])

    await sets.checkOutTireSet({ id })
    await sets.returnTireSet({ id, locationId: shelf, treatments: ['wash_tires'] })

    // The balancing was last season's.
    expect(await billed()).toEqual(['wash_tires'])
    const quote = await jobs.createQuoteFromTireSet({ tireSetId: id, includeTires: false })
    expect(await db.quoteLabor.findMany({ where: { quoteId: quote.data?.id } })).toMatchObject([
      { total: 150 },
    ])
  })
})
