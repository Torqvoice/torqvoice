/**
 * Jobs that go with something else, on a real PostgreSQL (`npm run test:db`
 * with E2E_DATABASE_URL set): with their vehicle, or with the import that
 * brought the vehicle in.
 *
 * The database takes them along by cascade, invoices and payments too, and
 * says nothing about the parts they used. So an undo has to refuse when it
 * would delete an invoice the customer holds, and every one of these deletes
 * has to put the parts back on the shelf, as deleting the job itself does.
 *
 * It makes one person and one workshop of its own and removes them again; it
 * empties nothing.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TxClient } from '@/lib/db'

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
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string, values?: { invoices: string }) =>
    `${key}: ${values?.invoices}`,
}))
const onInventoryChanged = vi.hoisted(() => vi.fn())
vi.mock('@/features/inventory/Lib/onInventoryChanged', () => ({ onInventoryChanged }))

const stamp = randomUUID().slice(0, 8)

let db: typeof import('@/lib/db')['db']
let imports: typeof import('@/features/import/Actions/importActions')
let deleteFromPage: typeof import('@/features/vehicles/Actions/deleteVehicle')['deleteVehicle']
let deleteFromList: typeof import('@/features/vehicles/Actions/vehicleActions')['deleteVehicle']

let batchId = ''
let partId = ''

async function makeVehicle(data: Record<string, unknown> = {}) {
  const vehicle = await db.vehicle.create({
    data: { make: 'Volvo', model: 'V70', year: 2010, ...data, ...session },
  })
  return vehicle.id
}

/** A job on the vehicle that took three of the part off the shelf. */
async function makeJob(vehicleId: string | null, data: Record<string, unknown> = {}) {
  const job = await db.serviceRecord.create({
    data: {
      title: 'Brake service',
      vehicleId,
      organizationId: session.organizationId,
      partItems: {
        create: {
          name: 'Brake pads',
          quantity: 3,
          unitPrice: 10,
          total: 30,
          inventoryPartId: partId,
        },
      },
      ...data,
    },
  })
  return job.id
}

const stock = async () =>
  (await db.inventoryPart.findUniqueOrThrow({ where: { id: partId } })).quantity
const ledger = () => db.stockMovement.findMany({ where: { inventoryPartId: partId } })
const jobs = () => db.serviceRecord.count({ where: { organizationId: session.organizationId } })

/**
 * Makes a change the action runs into: written but not committed when the
 * action starts, and committed once it is waiting on it.
 */
async function during<T>(change: (tx: TxClient) => Promise<unknown>, action: () => Promise<T>) {
  let running: Promise<T> | undefined
  await db.$transaction(async (tx) => {
    await change(tx)
    running = action()
    await vi.waitFor(async () => {
      const waiting = await db.$queryRaw<unknown[]>`
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`
      expect(waiting).toHaveLength(1)
    }, 3000)
  })
  return running as Promise<T>
}

beforeAll(async () => {
  ;({ db } = await import('@/lib/db'))
  imports = await import('@/features/import/Actions/importActions')
  ;({ deleteVehicle: deleteFromPage } = await import('@/features/vehicles/Actions/deleteVehicle'))
  ;({ deleteVehicle: deleteFromList } = await import('@/features/vehicles/Actions/vehicleActions'))
  const user = await db.user.create({
    data: { name: `Cascade ${stamp}`, email: `cascade-${stamp}@example.com` },
  })
  session.userId = user.id
  session.organizationId = (await db.organization.create({ data: { name: `Cascade ${stamp}` } })).id
})

beforeEach(async () => {
  onInventoryChanged.mockClear()
  const where = { organizationId: session.organizationId }
  await db.serviceRecord.deleteMany({ where })
  await db.vehicle.deleteMany({ where })
  await db.inventoryPart.deleteMany({ where })
  const part = await db.inventoryPart.create({
    data: { name: 'Brake pads', quantity: 7, ...session },
  })
  partId = part.id
  const batch = await db.importBatch.create({
    data: { source: 'csv', entity: 'vehicles', fileName: 'vehicles.csv', ...session },
  })
  batchId = batch.id
})

afterAll(async () => {
  if (session.organizationId) {
    await db.organization.delete({ where: { id: session.organizationId } })
  }
  if (session.userId) await db.user.delete({ where: { id: session.userId } })
  await db.$disconnect()
})

describe('deleting a vehicle', () => {
  it.each([
    ['its page', () => deleteFromPage],
    ['the list', () => deleteFromList],
  ])('from %s puts the parts of its jobs back in stock', async (_, action) => {
    const vehicleId = await makeVehicle()
    await makeJob(vehicleId, { invoiceNumber: '1001' })

    expect(await action()(vehicleId)).toMatchObject({ success: true })

    expect(await jobs()).toBe(0)
    expect(await stock()).toBe(10)
    expect(await ledger()).toEqual([
      expect.objectContaining({
        delta: 3,
        quantityAfter: 10,
        reason: 'service_record_deleted',
        serviceRecordLabel: '1001',
        userId: session.userId,
      }),
    ])
    expect(onInventoryChanged).toHaveBeenCalledWith(session.organizationId)
  })

  it('twice at once puts the parts back once', async () => {
    const vehicleId = await makeVehicle()
    for (let i = 0; i < 5; i++) await makeJob(vehicleId)

    await Promise.all([1, 2, 3, 4].map(() => deleteFromPage(vehicleId)))

    expect(await jobs()).toBe(0)
    expect(await stock()).toBe(7 + 5 * 3)
  })

  it('is refused when its invoice goes out at that moment', async () => {
    const vehicleId = await makeVehicle()
    const jobId = await makeJob(vehicleId, { invoiceNumber: '1004' })

    const result = await during(
      (tx) => tx.serviceRecord.update({ where: { id: jobId }, data: { issuedAt: new Date() } }),
      () => deleteFromPage(vehicleId)
    )

    expect(result).toMatchObject({ success: false, error: expect.stringContaining('1004') })
    expect(await jobs()).toBe(1)
    expect(await stock()).toBe(7)
  })

  it('returns a part added to its job at that moment', async () => {
    const vehicleId = await makeVehicle()
    const jobId = await makeJob(vehicleId, { partItems: undefined })

    await during(
      async (tx) => {
        await tx.servicePart.create({
          data: {
            name: 'Brake pads',
            quantity: 2,
            unitPrice: 10,
            total: 20,
            inventoryPartId: partId,
            serviceRecordId: jobId,
          },
        })
        await tx.inventoryPart.update({
          where: { id: partId },
          data: { quantity: { decrement: 2 } },
        })
      },
      () => deleteFromList(vehicleId)
    )

    expect(await jobs()).toBe(0)
    expect(await stock()).toBe(7)
  })

  it('leaves a job moved to another vehicle at that moment, and its parts used', async () => {
    const vehicleId = await makeVehicle()
    const other = await makeVehicle()
    const jobId = await makeJob(vehicleId)

    await during(
      (tx) => tx.serviceRecord.update({ where: { id: jobId }, data: { vehicleId: other } }),
      () => deleteFromPage(vehicleId)
    )

    expect(await db.serviceRecord.findUnique({ where: { id: jobId } })).toMatchObject({
      vehicleId: other,
    })
    expect(await stock()).toBe(7)
  })
})

describe('undoing an import', () => {
  it.each([
    ['was issued', { issuedAt: new Date() }],
    ['was sent', { sentAt: new Date() }],
    ['has a payment', { payments: { create: { amount: 50, method: 'card' } } }],
  ])('is refused when a job added to an imported vehicle %s', async (_, invoice) => {
    const vehicleId = await makeVehicle({ importBatchId: batchId })
    await makeJob(vehicleId, { invoiceNumber: '1002', ...invoice })

    const result = await imports.undoImportBatch(batchId)

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/undoRefused: 1002/)
    expect(await jobs()).toBe(1)
    expect(await stock()).toBe(7)
    expect(await db.importBatch.findUnique({ where: { id: batchId } })).toMatchObject({
      status: 'completed',
    })
  })

  it('is refused when an imported customer has bought over the counter since', async () => {
    const customer = await db.customer.create({
      data: { name: 'Sample Customer', importBatchId: batchId, ...session },
    })
    await makeJob(null, { customerId: customer.id, invoiceNumber: '1003', issuedAt: new Date() })

    const result = await imports.undoImportBatch(batchId)

    expect(result.error).toMatch(/undoRefused: 1003/)
    expect(await db.customer.count({ where: { id: customer.id } })).toBe(1)
  })

  it('is refused when an imported customer has an invoice on a vehicle of their own', async () => {
    const customer = await db.customer.create({
      data: { name: 'Sample Customer', importBatchId: batchId, ...session },
    })
    const vehicleId = await makeVehicle({ customerId: customer.id })
    await makeJob(vehicleId, { invoiceNumber: '1005', sentAt: new Date() })

    const result = await imports.undoImportBatch(batchId)

    expect(result.error).toMatch(/undoRefused: 1005/)
    expect(await db.vehicle.findUnique({ where: { id: vehicleId } })).toMatchObject({
      customerId: customer.id,
    })
  })

  it('is refused when an invoice is paid at that moment', async () => {
    const vehicleId = await makeVehicle({ importBatchId: batchId })
    const jobId = await makeJob(vehicleId, { invoiceNumber: '1006' })

    const result = await during(
      (tx) => tx.payment.create({ data: { amount: 50, method: 'card', serviceRecordId: jobId } }),
      () => imports.undoImportBatch(batchId)
    )

    expect(result.error).toMatch(/undoRefused: 1006/)
    expect(await db.payment.count({ where: { serviceRecordId: jobId } })).toBe(1)
  })

  it('is refused for a job from another import too', async () => {
    const other = await db.importBatch.create({
      data: { source: 'csv', entity: 'services', fileName: 'history.csv', ...session },
    })
    const vehicleId = await makeVehicle({ importBatchId: batchId })
    await makeJob(vehicleId, { manuallyPaid: true, importBatchId: other.id })
    expect(await imports.undoImportBatch(batchId)).toMatchObject({ success: false })
    expect(await jobs()).toBe(1)
  })

  it('takes back its own settled jobs, and returns the parts of a job nobody was sent', async () => {
    const vehicleId = await makeVehicle({ importBatchId: batchId })
    await makeJob(vehicleId, { manuallyPaid: true, importBatchId: batchId, partItems: undefined })
    await makeJob(vehicleId, { title: 'Added since' })

    // The question asked before the undo counts both.
    const listed = await imports.listImportBatches()
    expect(listed.data?.find((batch) => batch.id === batchId)?.attached).toEqual({
      customers: 0,
      vehicles: 1,
      serviceRecords: 2,
    })

    expect(await imports.undoImportBatch(batchId)).toMatchObject({
      success: true,
      data: { customers: 0, vehicles: 1, serviceRecords: 2 },
    })
    expect(await jobs()).toBe(0)
    expect(await stock()).toBe(10)
    expect(await ledger()).toEqual([expect.objectContaining({ serviceRecordLabel: 'Added since' })])
  })

  it('pressed twice, or while its vehicle is deleted, returns the parts once', async () => {
    const vehicleId = await makeVehicle({ importBatchId: batchId })
    for (let i = 0; i < 5; i++) await makeJob(vehicleId)

    await Promise.all([
      imports.undoImportBatch(batchId),
      imports.undoImportBatch(batchId),
      deleteFromPage(vehicleId),
    ])

    expect(await jobs()).toBe(0)
    expect(await stock()).toBe(7 + 5 * 3)
  })
})
