/**
 * Stock changed by hand, on a real PostgreSQL (`npm run test:db` with
 * E2E_DATABASE_URL set): a scan that adds to the shelf, and an edit of the
 * part. Two people receiving the same part must both count, and the ledger
 * must say who changed the balance; both rest on SQL that the unit tests mock.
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
vi.mock('@/features/inventory/Lib/onInventoryChanged', () => ({ onInventoryChanged: vi.fn() }))

const stamp = randomUUID().slice(0, 8)

let db: typeof import('@/lib/db')['db']
let actions: typeof import('@/features/inventory/Actions/inventoryActions')

const makePart = (data: Record<string, unknown> = {}) =>
  db.inventoryPart.create({
    data: {
      name: `Oil filter ${stamp}`,
      quantity: 0,
      minQuantity: 2,
      unitCost: 40,
      sellPrice: 99,
      ...data,
      ...session,
    },
  })
const read = (id: string) => db.inventoryPart.findUniqueOrThrow({ where: { id } })
const ledgerOf = (id: string) =>
  db.stockMovement.findMany({ where: { inventoryPartId: id }, orderBy: { createdAt: 'asc' } })

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  actions = await import('@/features/inventory/Actions/inventoryActions')
  const user = await db.user.create({
    data: { name: `Manual ${stamp}`, email: `manual-${stamp}@example.com` },
  })
  session.userId = user.id
  session.organizationId = (await db.organization.create({ data: { name: `Manual ${stamp}` } })).id
})

afterAll(async () => {
  if (session.organizationId) {
    await db.organization.delete({ where: { id: session.organizationId } })
  }
  if (session.userId) await db.user.delete({ where: { id: session.userId } })
  await db.$disconnect()
})

describe('adding to stock from a scan', () => {
  it('counts every one of ten scans that land together, each in the ledger', async () => {
    const part = await makePart()

    const results = await Promise.all(
      Array.from({ length: 10 }, () => actions.adjustInventoryStock({ id: part.id, adjustment: 1 }))
    )

    expect(results.every((r) => r.success)).toBe(true)
    expect((await read(part.id)).quantity).toBe(10)
    const ledger = await ledgerOf(part.id)
    expect(ledger.map((row) => row.quantityAfter).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ])
    expect(ledger[0]).toMatchObject({
      delta: 1,
      reason: 'manual_adjustment',
      userId: session.userId,
    })
  })

  it('receives onto a part that jobs took below zero', async () => {
    const part = await makePart({ quantity: -8 })
    const result = await actions.adjustInventoryStock({ id: part.id, adjustment: 5 })
    expect(result).toMatchObject({ success: true, data: { quantity: -3 } })
    expect((await read(part.id)).quantity).toBe(-3)
  })

  it('refuses taking away more than there is, and leaves no trace of the try', async () => {
    const part = await makePart({ quantity: 2 })
    const result = await actions.adjustInventoryStock({ id: part.id, adjustment: -3 })
    expect(result).toMatchObject({ success: false, error: 'Insufficient stock' })
    expect((await read(part.id)).quantity).toBe(2)
    expect(await ledgerOf(part.id)).toEqual([])
  })
})

describe('editing a part', () => {
  it('leaves the count, the prices and the reorder point alone when they are not sent', async () => {
    const part = await makePart({ quantity: 7 })
    expect(await actions.updateInventoryPart({ id: part.id, name: 'Renamed' })).toMatchObject({
      success: true,
    })
    expect(await read(part.id)).toMatchObject({
      name: 'Renamed',
      quantity: 7,
      minQuantity: 2,
      unitCost: 40,
      sellPrice: 99,
    })
    expect(await ledgerOf(part.id)).toEqual([])
  })

  it('notes a corrected count in the ledger as a manual adjustment', async () => {
    const part = await makePart({ quantity: 7 })
    await actions.updateInventoryPart({ id: part.id, quantity: 12 })
    expect((await read(part.id)).quantity).toBe(12)
    expect(await ledgerOf(part.id)).toEqual([
      expect.objectContaining({
        delta: 5,
        quantityAfter: 12,
        reason: 'manual_adjustment',
        userId: session.userId,
      }),
    ])
  })

  it('saves a part that stands below zero, also from a page that sends the count back', async () => {
    const part = await makePart({ quantity: -3 })
    const result = await actions.updateInventoryPart({ id: part.id, sellPrice: 120, quantity: -3 })
    expect(result).toMatchObject({ success: true })
    expect(await read(part.id)).toMatchObject({ quantity: -3, sellPrice: 120 })
    expect(await ledgerOf(part.id)).toEqual([])
  })

  it('still refuses a negative count typed by hand', async () => {
    const part = await makePart({ quantity: 3 })
    const result = await actions.updateInventoryPart({ id: part.id, quantity: -1 })
    expect(result).toMatchObject({ success: false, error: 'Quantity must be 0 or more' })
    expect((await read(part.id)).quantity).toBe(3)
  })

  it('starts counting from what is typed when tracking is switched back on', async () => {
    const part = await makePart({ trackStock: false })
    await actions.updateInventoryPart({ id: part.id, trackStock: true, quantity: 4 })
    expect(await read(part.id)).toMatchObject({ quantity: 4, trackStock: true })
    expect(await ledgerOf(part.id)).toEqual([
      expect.objectContaining({ delta: 4, quantityAfter: 4, reason: 'manual_adjustment' }),
    ])
  })
})

describe('a part counted in parts of a unit', () => {
  it('keeps a clean count when oil is taken a bit at a time', async () => {
    const part = await makePart({ quantity: 5, unit: 'l' })
    await actions.adjustInventoryStock({ id: part.id, adjustment: -0.9 })
    const result = await actions.adjustInventoryStock({ id: part.id, adjustment: -0.9 })
    // 5 - 0.9 - 0.9 comes to 3.1999999999999997 in floating point.
    expect(result).toMatchObject({ success: true, data: { quantity: 3.2 } })
    expect((await ledgerOf(part.id)).map((row) => row.quantityAfter)).toEqual([4.1, 3.2])
  })

  it('can be emptied to the last drop', async () => {
    const part = await makePart({ quantity: 1, unit: 'l' })
    await actions.adjustInventoryStock({ id: part.id, adjustment: -0.9 })
    const result = await actions.adjustInventoryStock({ id: part.id, adjustment: -0.1 })
    expect(result).toMatchObject({ success: true, data: { quantity: 0 } })
  })

  it('writes a clean change in the history when the count is corrected', async () => {
    const part = await makePart({ quantity: 5.1, unit: 'l' })
    await actions.updateInventoryPart({ id: part.id, quantity: 8.3 })
    expect(await ledgerOf(part.id)).toEqual([
      expect.objectContaining({ delta: 3.2, quantityAfter: 8.3 }),
    ])
  })
})

describe('Apply Markup over existing prices', () => {
  it('leaves a part without a cost at the price it has', async () => {
    const fee = await makePart({ name: 'Environmental fee', unitCost: 0, sellPrice: 50 })
    const filter = await makePart({ unitCost: 40, sellPrice: 99 })
    const result = await actions.applyMarkupToAll({ multiplier: 1.5, overrideExisting: true })
    expect(result.success).toBe(true)
    expect((await read(fee.id)).sellPrice).toBe(50)
    expect((await read(filter.id)).sellPrice).toBe(60)
  })
})
