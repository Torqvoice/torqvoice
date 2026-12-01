/**
 * A quote has a saved vehicle or a typed one, never both, whatever the page
 * sends; and a page from before the typed one leaves it alone.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/workshop-timezone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workshop-timezone')>()),
  workshopTimeZone: async () => 'Pacific/Auckland',
}))
const assertQuoteEditable = vi.hoisted(() => vi.fn())
vi.mock('@/lib/document-lock.server', () => ({
  assertQuoteEditable,
  assertInvoiceEditable: vi.fn(),
  getDocumentLockSettings: vi.fn().mockResolvedValue({}),
}))
vi.mock('@/lib/db', () => ({
  db: {
    $queryRaw: async () => [],
    user: { findUnique: vi.fn() },
    appSetting: { findMany: vi.fn() },
    vehicle: { findFirst: vi.fn() },
    customer: { findFirst: vi.fn() },
    quote: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { createQuote, updateQuote } from '@/features/quotes/Actions/quoteActions'

const focus = { year: '2017', make: 'Ford', model: 'Focus', licensePlate: 'zz17 fcs', vin: '' }
const stored = {
  typedVehicleYear: 2017,
  typedVehicleMake: 'Ford',
  typedVehicleModel: 'Focus',
  typedVehiclePlate: 'ZZ17 FCS',
  typedVehicleVin: null,
}
const emptied = {
  typedVehicleYear: null,
  typedVehicleMake: null,
  typedVehicleModel: null,
  typedVehiclePlate: null,
  typedVehicleVin: null,
}

const quoteRow = {
  id: 'q-1',
  organizationId: 'org-1',
  status: 'draft',
  vehicleId: null,
  subtotal: 0,
  discountAmount: 0,
  taxRate: 0,
  taxInclusive: false,
  taxComponents: null,
  ...stored,
}
const tx = {
  quote: { create: vi.fn(), update: vi.fn() },
  quoteEquipment: { deleteMany: vi.fn() },
  quotePart: { deleteMany: vi.fn(), createMany: vi.fn() },
  quoteLabor: { deleteMany: vi.fn(), createMany: vi.fn() },
}

beforeEach(() => {
  vi.clearAllMocks()
  assertQuoteEditable.mockResolvedValue(undefined)
  vi.mocked(getCachedSession).mockResolvedValue({
    user: { id: 'user-1', email: 'a@example.com' },
  } as never)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  } as never)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([] as never)
  vi.mocked(db.vehicle.findFirst).mockResolvedValue({ id: 'v-1' } as never)
  vi.mocked(db.customer.findFirst).mockResolvedValue(null as never)
  vi.mocked(db.quote.findFirst).mockResolvedValue(quoteRow as never)
  tx.quote.create.mockResolvedValue({ id: 'q-1', quoteNumber: 'QT-1001' })
  tx.quote.update.mockResolvedValue(quoteRow)
  vi.mocked(db.$transaction).mockImplementation((async (fn: (client: typeof tx) => unknown) =>
    fn(tx)) as never)
})

const created = () => tx.quote.create.mock.calls[0][0].data
const written = () => tx.quote.update.mock.calls[0][0].data

describe('a new quote', () => {
  it('keeps the vehicle typed on it, and points at no saved one', async () => {
    const result = await createQuote({ title: 'Front brakes', typedVehicle: focus })
    expect(result.success).toBe(true)
    expect(created()).toMatchObject(stored)
    expect(created().vehicleId).toBeUndefined()
    // Not handed on as a field the table does not have.
    expect(created()).not.toHaveProperty('typedVehicle')
  })

  it('refuses a saved vehicle and a typed one together', async () => {
    const result = await createQuote({
      title: 'Front brakes',
      vehicleId: 'v-1',
      typedVehicle: focus,
    })
    expect(result.success).toBe(false)
    expect(tx.quote.create).not.toHaveBeenCalled()
  })

  it('refuses a typed vehicle with neither make nor model', async () => {
    const result = await createQuote({
      title: 'Front brakes',
      typedVehicle: { ...focus, make: '', model: '' },
    })
    expect(result.success).toBe(false)
    expect(result.fieldErrors?.[0].field).toBe('typedVehicle.make')
  })

  it('from an older page has no typed vehicle', async () => {
    await createQuote({ title: 'Front brakes', vehicleId: 'v-1' })
    expect(created().vehicleId).toBe('v-1')
    expect(created().typedVehicleMake).toBeUndefined()
  })
})

describe('saving a quote', () => {
  it('with a typed vehicle takes the saved one off', async () => {
    await updateQuote({ id: 'q-1', title: 'T', vehicleId: '', typedVehicle: focus })
    expect(written()).toMatchObject({ vehicleId: null, ...stored })
    expect(written()).not.toHaveProperty('typedVehicle')
  })

  it('with a saved vehicle takes the typed one off', async () => {
    await updateQuote({ id: 'q-1', title: 'T', vehicleId: 'v-1', typedVehicle: null })
    expect(written()).toMatchObject({ vehicleId: 'v-1', ...emptied })
  })

  it('with neither clears both', async () => {
    await updateQuote({ id: 'q-1', title: 'T', vehicleId: '', typedVehicle: null })
    expect(written()).toMatchObject({ vehicleId: null, ...emptied })
  })

  it('with both is refused', async () => {
    const result = await updateQuote({
      id: 'q-1',
      title: 'T',
      vehicleId: 'v-1',
      typedVehicle: focus,
    })
    expect(result.success).toBe(false)
    expect(tx.quote.update).not.toHaveBeenCalled()
  })

  it('from a page that does not know the typed one leaves it alone', async () => {
    await updateQuote({ id: 'q-1', title: 'Renamed', vehicleId: '' })
    for (const column of Object.keys(stored)) expect(written()).not.toHaveProperty(column)
  })

  it('from such a page that picks a saved vehicle takes the typed one off', async () => {
    await updateQuote({ id: 'q-1', title: 'T', vehicleId: 'v-1' })
    expect(written()).toMatchObject({ vehicleId: 'v-1', ...emptied })
  })

  it('that says nothing of the vehicle leaves a saved one alone too', async () => {
    vi.mocked(db.quote.findFirst).mockResolvedValue({
      ...quoteRow,
      ...emptied,
      vehicleId: 'v-1',
    } as never)
    tx.quote.update.mockResolvedValue({ ...quoteRow, vehicleId: 'v-1' })
    await updateQuote({ id: 'q-1', title: 'Renamed' })
    expect(written().vehicleId).toBeUndefined()
    for (const column of Object.keys(stored)) expect(written()).not.toHaveProperty(column)
    expect(tx.quoteEquipment.deleteMany).not.toHaveBeenCalled()
  })

  it('never points at another workshop’s vehicle', async () => {
    vi.mocked(db.vehicle.findFirst).mockResolvedValue(null as never)
    const result = await updateQuote({ id: 'q-1', title: 'T', vehicleId: 'theirs' })
    expect(result.success).toBe(false)
    expect(db.vehicle.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'theirs', organizationId: 'org-1' } })
    )
    expect(tx.quote.update).not.toHaveBeenCalled()
  })

  it('is refused on a locked quote, as its other fields are', async () => {
    assertQuoteEditable.mockRejectedValue(new Error('Locked'))
    const result = await updateQuote({ id: 'q-1', title: 'T', typedVehicle: focus })
    expect(result).toMatchObject({ success: false, error: 'Locked' })
    expect(tx.quote.update).not.toHaveBeenCalled()
  })
})
