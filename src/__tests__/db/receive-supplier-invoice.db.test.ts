/**
 * Receiving a supplier invoice into stock, on a real PostgreSQL (`npm run
 * test:db` with E2E_DATABASE_URL set).
 *
 * What is on the shelf, the ledger and the cost must agree after a delivery,
 * and the same invoice must not be counted in twice, not even by two people
 * pressing the button at once. That rests on SQL and a lock, which mocks of
 * the database cannot show. So does finding a stocked part by its number.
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
const visionCompletion = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ai', () => ({ visionCompletion }))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: async () => ({ user: { id: session.userId }, session: {} }),
  getCachedMembership: async () => ({ organizationId: session.organizationId, role: 'owner' }),
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/features/inventory/Lib/onInventoryChanged', () => ({ onInventoryChanged: vi.fn() }))

const stamp = randomUUID().slice(0, 8)

let db: typeof import('@/lib/db')['db']
let receive: typeof import('@/features/inventory/Actions/receiveSupplierInvoice')['receiveSupplierInvoice']
let scan: typeof import('@/features/inventory/Lib/supplierInvoiceScan.server')['scanSupplierInvoice']
let organizationId = ''
let otherOrganizationId = ''
let userId = ''

const makePart = (data: Record<string, unknown>, org = organizationId) =>
  db.inventoryPart.create({
    data: {
      name: 'Oil filter',
      quantity: 3,
      unitCost: 40,
      sellPrice: 99,
      ...data,
      userId,
      organizationId: org,
    },
  })

const line = (data: Record<string, unknown> = {}) => ({
  inventoryPartId: null,
  name: 'Oil filter',
  partNumber: 'OF-1001',
  barcode: '',
  unit: '',
  quantity: 5,
  unitCost: 50,
  ...data,
})
const invoice = (lines: unknown[], data: Record<string, unknown> = {}) => ({
  supplier: 'Parts Co',
  invoiceNumber: randomUUID(),
  lines,
  ...data,
})
const parts = () => db.inventoryPart.findMany({ where: { organizationId } })
const ledger = () => db.stockMovement.findMany({ where: { organizationId } })

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ receiveSupplierInvoice: receive } = await import(
    '@/features/inventory/Actions/receiveSupplierInvoice'
  ))
  ;({ scanSupplierInvoice: scan } = await import(
    '@/features/inventory/Lib/supplierInvoiceScan.server'
  ))
  const user = await db.user.create({
    data: { name: `Invoice ${stamp}`, email: `invoice-${stamp}@example.com` },
  })
  userId = user.id
  organizationId = (await db.organization.create({ data: { name: `Invoice ${stamp}` } })).id
  otherOrganizationId = (await db.organization.create({ data: { name: `Other ${stamp}` } })).id
  Object.assign(session, { userId, organizationId })
})

beforeEach(async () => {
  await db.inventoryPart.deleteMany({
    where: { organizationId: { in: [organizationId, otherOrganizationId] } },
  })
  await db.stockMovement.deleteMany({ where: { organizationId } })
})

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: [organizationId, otherOrganizationId] } } })
  if (userId) await db.user.delete({ where: { id: userId } })
  await db.$disconnect()
})

describe('receiving a supplier invoice', () => {
  it('counts the delivery in, takes the new cost and leaves the sell price', async () => {
    const part = await makePart({})
    const result = await receive(
      invoice([line({ inventoryPartId: part.id })], { invoiceNumber: '4711' })
    )

    expect(result).toMatchObject({ success: true, data: { status: 'received', restocked: 1 } })
    expect(await parts()).toEqual([
      expect.objectContaining({ quantity: 8, unitCost: 50, sellPrice: 99, supplier: 'Parts Co' }),
    ])
    expect(await ledger()).toEqual([
      expect.objectContaining({
        inventoryPartId: part.id,
        delta: 5,
        quantityAfter: 8,
        reason: 'supplier_invoice',
        note: '4711 · Parts Co',
      }),
    ])
  })

  it('adds a part the workshop did not have once, from two lines of it', async () => {
    const result = await receive(invoice([line(), line({ partNumber: 'of 1001', quantity: 2 })]))
    expect(result).toMatchObject({ data: { restocked: 0, created: 1 } })
    expect(await parts()).toEqual([
      expect.objectContaining({
        name: 'Oil filter',
        partNumber: 'OF-1001',
        quantity: 7,
        unitCost: 50,
      }),
    ])
  })

  it("prices a new part with the workshop's markup, the catalog's own first", async () => {
    const setting = (key: string, value: string) =>
      db.appSetting.create({ data: { key, value, userId, organizationId } })
    await setting('parts.defaultMarkupPercent', '40')
    await receive(invoice([line()]))
    expect((await parts())[0]).toMatchObject({ unitCost: 50, sellPrice: 70 })

    await setting('inventory.markupMultiplier', '2')
    await receive(invoice([line({ partNumber: 'AF-2002' })]))
    const added = (await parts()).find((part) => part.partNumber === 'AF-2002')
    expect(added).toMatchObject({ unitCost: 50, sellPrice: 100 })
    await db.appSetting.deleteMany({ where: { organizationId } })
  })

  it('keeps the purchase tax that is in each new cost', async () => {
    const taxed = { unitCost: 53.5, costTaxPercent: 7 }
    const stocked = await makePart({})
    const free = await makePart({ name: 'Free replacement', costTaxPercent: 20 })
    await receive(
      invoice([
        line({ inventoryPartId: stocked.id, ...taxed }),
        line({ partNumber: 'AF-2002', name: 'Air filter', ...taxed }),
        line({ inventoryPartId: free.id, unitCost: 0, costTaxPercent: 7 }),
      ])
    )
    const byName = Object.fromEntries((await parts()).map((part) => [part.name, part]))
    expect(byName[stocked.name]).toMatchObject(taxed)
    expect(byName['Air filter']).toMatchObject(taxed)
    expect(byName['Free replacement']).toMatchObject({ unitCost: 40, costTaxPercent: 20 })
  })

  it('does not count the same invoice twice unless told to', async () => {
    const delivery = invoice([line()])
    await receive(delivery)
    expect(await receive(delivery)).toMatchObject({ data: { status: 'receivedBefore' } })
    expect((await parts()).map((part) => part.quantity)).toEqual([5])

    const [part] = await parts()
    const again = invoice([line({ inventoryPartId: part.id })], {
      invoiceNumber: delivery.invoiceNumber,
      again: true,
    })
    expect(await receive(again)).toMatchObject({ data: { status: 'received' } })
    expect((await parts()).map((p) => p.quantity)).toEqual([10])
  })

  it('counts it once when two people receive it at the same moment', async () => {
    const part = await makePart({})
    const delivery = invoice([line({ inventoryPartId: part.id })])
    const results = await Promise.all([receive(delivery), receive(delivery)])
    expect(results.map((result) => result.data?.status).sort()).toEqual([
      'received',
      'receivedBefore',
    ])
    expect((await parts())[0].quantity).toBe(8)
  })

  it('writes nothing at all when a line names a part of another workshop', async () => {
    const mine = await makePart({})
    const theirs = await makePart({}, otherOrganizationId)
    const result = await receive(
      invoice([line({ inventoryPartId: mine.id }), line({ inventoryPartId: theirs.id })])
    )
    expect(result.success).toBe(false)
    expect((await parts())[0]).toMatchObject({ quantity: 3, unitCost: 40 })
    const untouched = await db.inventoryPart.findUniqueOrThrow({ where: { id: theirs.id } })
    expect(untouched).toMatchObject({ quantity: 3, unitCost: 40 })
  })

  it('refuses a part whose stock is not counted, and leaves the rest alone', async () => {
    const counted = await makePart({})
    const fee = await makePart({ name: 'Shop supplies', trackStock: false })
    const result = await receive(
      invoice([line({ inventoryPartId: counted.id }), line({ inventoryPartId: fee.id })])
    )
    expect(result.success).toBe(false)
    expect((await parts()).every((part) => part.quantity === 3)).toBe(true)
  })

  it('keeps the barcode of a new part, so the next invoice finds it', async () => {
    await receive(
      invoice([
        line({ partNumber: '', barcode: '4006381333931' }),
        line({ partNumber: '', barcode: ' 4006381333931', quantity: 1 }),
      ])
    )
    expect(await parts()).toEqual([
      expect.objectContaining({ barcode: '4006381333931', quantity: 6 }),
    ])
  })

  it('adds a new part without a barcode that another part, even an archived one, has', async () => {
    await makePart({ barcode: '4006381333931', isArchived: true })
    const result = await receive(invoice([line({ barcode: '4006381333931' })]))
    expect(result).toMatchObject({ data: { created: 1 } })
    const added = (await parts()).find((part) => !part.isArchived)
    expect(added).toMatchObject({ barcode: null, quantity: 5 })
  })

  it('keeps the cost of a part that came for free', async () => {
    const part = await makePart({})
    await receive(invoice([line({ inventoryPartId: part.id, unitCost: 0 })]))
    expect((await parts())[0]).toMatchObject({ quantity: 8, unitCost: 40 })
  })
})

describe('finding the stocked part of a line', () => {
  const read = async (lines: Record<string, unknown>[], matchStock = true) => {
    visionCompletion.mockResolvedValue(
      JSON.stringify({
        lines: lines.map((l) => ({ name: 'Part', quantity: 1, unitPrice: 1, lineTotal: 1, ...l })),
      })
    )
    const scanned = await scan({
      organizationId,
      pages: ['data:image/jpeg;base64,AA=='],
      pdfText: '',
      includedAi: false,
      matchStock,
    })
    return scanned.lines.map((l) => l.stock?.id ?? null)
  }

  it('goes by number however it is spaced, and by barcode', async () => {
    const byNumber = await makePart({ partNumber: '06A 115 561 B' })
    const byBarcode = await makePart({ barcode: '4006381333931' })
    expect(
      await read([
        { partNumber: '06a-115-561-b' },
        { barcode: '4006381333931' },
        { partNumber: 'X-9999' },
      ])
    ).toEqual([byNumber.id, byBarcode.id, null])
  })

  it('leaves it to the person when two parts share the number', async () => {
    await makePart({ partNumber: 'OF-1001' })
    await makePart({ partNumber: 'OF 1001' })
    expect(await read([{ partNumber: 'OF1001' }])).toEqual([null])
  })

  it('shows nothing of another workshop, of the archive, or to someone who may not see stock', async () => {
    await makePart({ partNumber: 'OF-1001' }, otherOrganizationId)
    await makePart({ partNumber: 'OF-1001', isArchived: true })
    expect(await read([{ partNumber: 'OF-1001' }])).toEqual([null])
    await makePart({ partNumber: 'OF-1001' })
    expect(await read([{ partNumber: 'OF-1001' }], false)).toEqual([null])
  })
})
