/**
 * A vehicle that is only on a quote, on a real PostgreSQL (`npm run test:db`):
 * converting saves it once and only once, finds the one the workshop already
 * has, and leaves nothing behind when it fails; and the quote list sorts and
 * searches it among the saved ones.
 *
 * It makes one person and two workshops of its own and removes them again.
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
process.env.DATABASE_URL = url

/** Who the action believes is signed in. */
const signedIn = vi.hoisted(() => ({
  userId: '',
  organizationId: '',
  role: 'owner',
  permissions: [] as { action: string; subject: string }[],
}))

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: async () => ({ user: { id: signedIn.userId, email: 'q@example.com' } }),
  getCachedMembership: async () => ({
    organizationId: signedIn.organizationId,
    role: signedIn.role,
    roleId: null,
    customRole:
      signedIn.role === 'owner' ? null : { isAdmin: false, permissions: signedIn.permissions },
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))

const stamp = randomUUID().slice(0, 8)
let db: typeof import('@/lib/db')['db']
let convert: typeof import('@/features/quotes/Actions/convertTypedQuote')['convertQuoteWithTypedVehicle']
let find: typeof import('@/features/quotes/Actions/findSavedVehicle')['findSavedVehicle']
let rows: typeof import('@/features/quotes/Actions/getQuoteRows')['getQuoteRows']
let org = ''
let otherOrg = ''
let customerId = ''

const focus = {
  typedVehicleYear: 2017,
  typedVehicleMake: 'Ford',
  typedVehicleModel: 'Focus',
  typedVehiclePlate: 'ZZ17 FCS',
  typedVehicleVin: null as string | null,
}

const newQuote = (data: Record<string, unknown> = {}) =>
  db.quote.create({
    data: {
      title: 'ZZ Front brakes',
      status: 'accepted',
      userId: signedIn.userId,
      organizationId: org,
      customerId,
      ...focus,
      ...data,
    },
  })

const newVehicle = (data: Record<string, unknown> = {}) =>
  db.vehicle.create({
    data: {
      make: 'Ford',
      model: 'Focus',
      year: 2017,
      userId: signedIn.userId,
      organizationId: org,
      ...data,
    } as never,
  })

const save = (quoteId: string, over: Record<string, unknown> = {}) =>
  convert({ quoteId, vehicle: { kind: 'save' }, ...over })

beforeAll(async () => {
  if (!url) throw new Error('E2E_DATABASE_URL is not set')
  ;({ db } = await import('@/lib/db'))
  ;({ convertQuoteWithTypedVehicle: convert } = await import(
    '@/features/quotes/Actions/convertTypedQuote'
  ))
  ;({ findSavedVehicle: find } = await import('@/features/quotes/Actions/findSavedVehicle'))
  ;({ getQuoteRows: rows } = await import('@/features/quotes/Actions/getQuoteRows'))
  const user = await db.user.create({
    data: { name: `Quote only ${stamp}`, email: `quote-only-${stamp}@example.com` },
  })
  signedIn.userId = user.id
  org = (await db.organization.create({ data: { name: `Quote only ${stamp}` } })).id
  otherOrg = (await db.organization.create({ data: { name: `Quote only other ${stamp}` } })).id
  signedIn.organizationId = org
  await db.organizationMember.create({
    data: { userId: user.id, organizationId: org, role: 'owner' },
  })
})

beforeEach(async () => {
  signedIn.organizationId = org
  signedIn.role = 'owner'
  signedIn.permissions = []
  await clear()
  customerId = (
    await db.customer.create({
      data: { name: 'ZZ Jane Example', userId: signedIn.userId, organizationId: org },
    })
  ).id
})

async function clear() {
  for (const organizationId of [org, otherOrg]) {
    await db.appSetting.deleteMany({ where: { organizationId } })
    await db.quote.deleteMany({ where: { organizationId } })
    await db.serviceRecord.deleteMany({ where: { organizationId } })
    await db.vehicle.deleteMany({ where: { organizationId } })
    await db.customer.deleteMany({ where: { organizationId } })
  }
}

afterAll(async () => {
  await clear()
  await db.organization.deleteMany({ where: { id: { in: [org, otherOrg] } } })
  await db.user.deleteMany({ where: { id: signedIn.userId } })
})

const vehicles = () => db.vehicle.findMany({ where: { organizationId: org } })
const jobs = () => db.serviceRecord.findMany({ where: { organizationId: org } })

describe('converting', () => {
  it('saves the vehicle for the quote’s customer and points the quote and the job at it', async () => {
    const quote = await newQuote()
    const result = await save(quote.id)
    expect(result.success).toBe(true)
    const [vehicle, ...more] = await vehicles()
    expect(more).toEqual([])
    expect(vehicle).toMatchObject({
      year: 2017,
      make: 'Ford',
      model: 'Focus',
      licensePlate: 'ZZ17 FCS',
      customerId,
    })
    expect((await jobs()).map((job) => job.vehicleId)).toEqual([vehicle.id])
    const after = await db.quote.findUniqueOrThrow({ where: { id: quote.id } })
    expect(after).toMatchObject({
      status: 'converted',
      vehicleId: vehicle.id,
      typedVehicleYear: null,
      typedVehicleMake: null,
      typedVehicleModel: null,
      typedVehiclePlate: null,
      typedVehicleVin: null,
    })
    // Its own entry in the log, as a vehicle added any other way has.
    await vi.waitFor(async () => {
      const actions = await db.auditLog.findMany({
        where: { organizationId: org, entityId: { in: [vehicle.id, quote.id] } },
        select: { action: true },
      })
      expect(actions.map((row) => row.action).sort()).toEqual(['quote.convert', 'vehicle.create'])
    })
  })

  it('makes a vehicle with no owner from a quote with no customer', async () => {
    const quote = await newQuote({ customerId: null })
    expect((await save(quote.id)).success).toBe(true)
    expect((await vehicles())[0].customerId).toBeNull()
  })

  it('takes what was missing from the dialog, and never instead of what the quote says', async () => {
    const quote = await newQuote({ typedVehicleYear: null, typedVehicleModel: null })
    const refused = await save(quote.id)
    expect(refused.success).toBe(false)
    expect(await vehicles()).toEqual([])
    expect(await jobs()).toEqual([])

    const result = await convert({
      quoteId: quote.id,
      vehicle: { kind: 'save', year: '2018', make: 'Opel', model: 'Fiesta' },
    })
    expect(result.success).toBe(true)
    expect((await vehicles())[0]).toMatchObject({ year: 2018, make: 'Ford', model: 'Fiesta' })
  })

  it('makes one vehicle and one job of two clicks at once', async () => {
    const quote = await newQuote()
    const results = await Promise.all([save(quote.id), save(quote.id)])
    expect(results.filter((result) => result.success)).toHaveLength(1)
    expect(results.find((result) => !result.success)?.error).toBe('Quote is already converted')
    expect(await vehicles()).toHaveLength(1)
    expect(await jobs()).toHaveLength(1)
  })

  it('leaves no vehicle behind when the conversion fails', async () => {
    const quote = await newQuote()
    // A part of another workshop's stock cannot be moved: the job is undone,
    // and the vehicle with it.
    vi.spyOn(
      await import('@/features/quotes/Lib/copyQuoteToJob'),
      'copyQuotePartsToJob'
    ).mockRejectedValueOnce(new Error('No stock'))
    const result = await save(quote.id)
    expect(result.success).toBe(false)
    expect(await vehicles()).toEqual([])
    expect(await jobs()).toEqual([])
    expect(await db.quote.findUniqueOrThrow({ where: { id: quote.id } })).toMatchObject({
      status: 'accepted',
      vehicleId: null,
      typedVehicleMake: 'Ford',
    })
    vi.restoreAllMocks()
  })

  it('uses a vehicle the workshop has, and adds none', async () => {
    const vehicle = await newVehicle()
    const quote = await newQuote()
    const result = await convert({
      quoteId: quote.id,
      vehicle: { kind: 'saved', vehicleId: vehicle.id },
    })
    expect(result.success).toBe(true)
    expect(await vehicles()).toHaveLength(1)
    expect(await db.quote.findUniqueOrThrow({ where: { id: quote.id } })).toMatchObject({
      vehicleId: vehicle.id,
      typedVehicleMake: null,
    })
  })

  it('adds to that vehicle’s open work order', async () => {
    const vehicle = await newVehicle()
    const job = await db.serviceRecord.create({
      data: {
        organizationId: org,
        vehicleId: vehicle.id,
        title: 'ZZ Diagnosis',
        status: 'in-progress',
        type: 'repair',
        serviceDate: new Date(),
      },
    })
    const quote = await newQuote()
    const result = await convert({
      quoteId: quote.id,
      vehicle: { kind: 'saved', vehicleId: vehicle.id },
      workOrder: { id: job.id },
    })
    expect(result).toMatchObject({ success: true, data: { id: job.id, addedToExisting: true } })
    expect(await jobs()).toHaveLength(1)
    expect(await db.quote.findUniqueOrThrow({ where: { id: quote.id } })).toMatchObject({
      status: 'converted',
      convertedToId: job.id,
      vehicleId: vehicle.id,
      typedVehicleMake: null,
    })
  })

  it('refuses another workshop’s vehicle, and another workshop’s quote', async () => {
    const theirs = await newVehicle({ organizationId: otherOrg })
    const quote = await newQuote()
    const wrongVehicle = await convert({
      quoteId: quote.id,
      vehicle: { kind: 'saved', vehicleId: theirs.id },
    })
    expect(wrongVehicle).toMatchObject({ success: false, error: 'Vehicle not found' })
    signedIn.organizationId = otherOrg
    expect(await save(quote.id)).toMatchObject({ success: false, error: 'Quote not found' })
    signedIn.organizationId = org
    expect(await jobs()).toEqual([])
    expect(await vehicles()).toEqual([])
  })

  it('refuses a quote that has got a saved vehicle since the dialog opened', async () => {
    const vehicle = await newVehicle()
    const quote = await newQuote()
    await db.quote.update({
      where: { id: quote.id },
      data: {
        vehicleId: vehicle.id,
        typedVehicleYear: null,
        typedVehicleMake: null,
        typedVehicleModel: null,
        typedVehiclePlate: null,
      },
    })
    expect((await save(quote.id)).success).toBe(false)
    expect(await vehicles()).toHaveLength(1)
    expect(await jobs()).toEqual([])
  })

  it('asks for the right to add vehicles only when one is added', async () => {
    signedIn.role = 'member'
    signedIn.permissions = [{ action: 'create', subject: 'services' }]
    const quote = await newQuote()
    expect(await save(quote.id)).toMatchObject({ success: false, forbidden: true })
    expect(await vehicles()).toEqual([])
    const vehicle = await newVehicle()
    expect(
      (await convert({ quoteId: quote.id, vehicle: { kind: 'saved', vehicleId: vehicle.id } }))
        .success
    ).toBe(true)
  })

  it('refuses a new vehicle on an open work order, which it cannot have', async () => {
    const quote = await newQuote()
    expect((await save(quote.id, { workOrder: { id: 'job' } })).success).toBe(false)
    expect(await vehicles()).toEqual([])
  })

  it('converts a locked quote, as any other conversion does', async () => {
    const quote = await newQuote()
    await db.appSetting.create({
      data: {
        organizationId: org,
        userId: signedIn.userId,
        key: 'quote.lockEnabled',
        value: 'true',
      },
    })
    expect((await save(quote.id)).success).toBe(true)
    expect((await jobs()).length).toBe(1)
  })
})

describe('the vehicle the workshop already has', () => {
  it('is found by VIN before plate, whatever the spaces and case', async () => {
    const byPlate = await newVehicle({ licensePlate: 'ZZ-17 FCS' })
    const byVin = await newVehicle({ vin: 'WVWZZZ1JZ3W386752', licensePlate: 'OTHER' })
    expect((await find({ plate: 'zz17fcs' })).data).toMatchObject({
      id: byPlate.id,
      matchedBy: 'plate',
      jobs: 0,
    })
    expect((await find({ plate: 'zz17fcs', vin: 'wvwzzz1jz 3w386752' })).data).toMatchObject({
      id: byVin.id,
      matchedBy: 'vin',
    })
    expect((await find({ plate: 'ZZ99 ZZZ', vin: 'NOPE' })).data).toBeNull()
    expect((await find({})).data).toBeNull()
  })

  it('is the customer’s own when two share a plate', async () => {
    const own = await newVehicle({ licensePlate: 'ZZ17 FCS', customerId })
    await newVehicle({ licensePlate: 'ZZ17FCS' })
    expect((await find({ plate: 'ZZ17 FCS', customerId })).data?.id).toBe(own.id)
  })

  it('counts its jobs without the cancelled ones', async () => {
    const vehicle = await newVehicle({ licensePlate: 'ZZ17 FCS' })
    for (const status of ['completed', 'pending', 'cancelled']) {
      await db.serviceRecord.create({
        data: {
          organizationId: org,
          vehicleId: vehicle.id,
          title: 'ZZ',
          status,
          type: 'repair',
          serviceDate: new Date(),
        },
      })
    }
    expect((await find({ plate: 'ZZ17 FCS' })).data?.jobs).toBe(2)
  })

  it('is never an archived one or another workshop’s', async () => {
    await newVehicle({ licensePlate: 'ZZ17 FCS', isArchived: true })
    await newVehicle({ licensePlate: 'ZZ17 FCS', organizationId: otherOrg })
    expect((await find({ plate: 'ZZ17 FCS' })).data).toBeNull()
  })

  it('is only for those who may see vehicles', async () => {
    signedIn.role = 'member'
    signedIn.permissions = [{ action: 'read', subject: 'quotes' }]
    expect(await find({ plate: 'ZZ17 FCS' })).toMatchObject({ success: false, forbidden: true })
  })
})

describe('the quote list', () => {
  const none = {
    typedVehicleYear: null,
    typedVehicleMake: null,
    typedVehicleModel: null,
    typedVehiclePlate: null,
  }

  it('sorts saved and typed vehicles together, batch by batch, each quote once', async () => {
    const makes = ['Audi', 'BMW', 'Ford', 'Volvo']
    for (let i = 0; i < 112; i++) {
      const make = makes[i % 4]
      if (i % 5 === 0) await newQuote({ title: `n${i}`, ...none })
      else if (i % 2 === 0) {
        const vehicle = await newVehicle({ make, model: `M${i % 3}`, year: 2000 + (i % 7) })
        await newQuote({ title: `s${i}`, ...none, vehicleId: vehicle.id })
      } else {
        await newQuote({
          title: `t${i}`,
          typedVehicleMake: make,
          typedVehicleModel: i % 3 === 0 ? null : `M${i % 3}`,
          typedVehicleYear: i % 4 === 0 ? null : 2000 + (i % 7),
        })
      }
    }
    for (const sortOrder of ['asc', 'desc'] as const) {
      const seen: string[] = []
      const shown: string[] = []
      let cursor: Parameters<typeof rows>[0]['cursor']
      let batches = 0
      do {
        const batch = await rows({ sortBy: 'vehicle', sortOrder, cursor })
        if (!batch.success || !batch.data) throw new Error(batch.error)
        for (const row of batch.data.rows) {
          seen.push(row.id)
          shown.push(
            row.vehicle
              ? [row.vehicle.make, row.vehicle.model, row.vehicle.year].join('\u0001')
              : row.typedVehicleMake
                ? [
                    row.typedVehicleMake,
                    row.typedVehicleModel ?? '',
                    row.typedVehicleYear ?? 0,
                  ].join('\u0001')
                : ''
          )
        }
        cursor = batch.data.nextCursor
        batches++
      } while (cursor && batches < 10)
      expect(new Set(seen).size).toBe(112)
      expect(seen).toHaveLength(112)
      // None last ascending and first descending; the rest in name order.
      const named = shown.filter(Boolean)
      expect(
        sortOrder === 'asc' ? shown.slice(0, named.length) : shown.slice(-named.length)
      ).toEqual(named)
      const inOrder = [...named].sort()
      expect(named).toEqual(sortOrder === 'asc' ? inOrder : inOrder.reverse())
    }
  })

  it('finds a quote by the vehicle it is for, saved or typed', async () => {
    const vehicle = await newVehicle({
      licensePlate: 'ZZ18 GLF',
      make: 'Volkswagen',
      model: 'Golf',
    })
    await newQuote({ title: 'saved', ...none, vehicleId: vehicle.id })
    await newQuote({ title: 'typed' })
    const titles = async (search: string) =>
      (await rows({ search })).data?.rows.map((row) => row.title)
    expect(await titles('2017 ford foc')).toEqual(['typed'])
    expect(await titles('ZZ17 FCS')).toEqual(['typed'])
    expect(await titles('zz18')).toEqual(['saved'])
    // Every word on the same vehicle.
    expect(await titles('ford golf')).toEqual([])
  })
})

describe('the printed quote', () => {
  it('carries the typed vehicle as it carries a saved one', async () => {
    const { assembleQuotePrint } = await import('@/features/quotes/Pdf/assembleQuotePrint')
    const { buildQuotePrintSpec } = await import('@/features/invoice-designer/Pdf/buildQuotePrint')
    const quote = await newQuote()
    const assembly = await assembleQuotePrint(quote.id, org, 'en')
    const spec = JSON.stringify(buildQuotePrintSpec(assembly!.input))
    expect(spec).toContain('2017 Ford Focus')
    expect(spec).toContain('ZZ17 FCS')
  })
})
