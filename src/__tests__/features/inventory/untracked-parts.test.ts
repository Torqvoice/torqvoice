/**
 * The rules for a part that does not track stock (a fee or consumable that is
 * charged but never counted): it is never low, it is left out of stock value,
 * and switching tracking off empties what was counted so far.
 *
 * That a job leaves its quantity alone is proved against PostgreSQL in
 * src/__tests__/db/untracked-stock.db.test.ts, since the rule is in the SQL.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/files/collect', () => ({
  inventoryPartFileUrls: vi.fn(async () => []),
}))
vi.mock('@/lib/files/manager', () => ({
  releaseFiles: vi.fn(async () => ({ removed: [], kept: [], skipped: [] })),
  parseStoredFileUrl: vi.fn(() => null),
}))
vi.mock('@/features/inventory/Lib/onInventoryChanged', () => ({
  onInventoryChanged: vi.fn(async () => undefined),
}))

vi.mock('@/lib/db', () => {
  const db = {
    // The stock helper's one statement: the part goes to the quantity asked
    // for and reports how far it moved.
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (run: unknown) =>
      typeof run === 'function' ? run(db) : Promise.all(run as Promise<unknown>[])
    ),
    user: { findUnique: vi.fn() },
    inventoryPart: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    stockMovement: { create: vi.fn(), createMany: vi.fn() },
    storedImage: { deleteMany: vi.fn(), createMany: vi.fn() },
    auditLog: { create: vi.fn() },
    appSetting: { findFirst: vi.fn(async () => null) },
  }
  return { db }
})

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import {
  adjustInventoryStock,
  createInventoryPart,
  updateInventoryPart,
} from '@/features/inventory/Actions/inventoryActions'
import { decideLowStockAlerts, isLow } from '@/features/inventory/Lib/lowStockAlerts'
import { getInventoryReport } from '@/features/reports/Actions/reportActions'

const ORG = 'org-1'

const m = db as any

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getCachedSession).mockResolvedValue({
    user: { id: 'user-1', email: 'owner@example.com' },
  } as any)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: ORG,
    role: 'owner',
    roleId: null,
    customRole: null,
  } as any)
  m.user.findUnique.mockResolvedValue({ isSuperAdmin: false })
  m.inventoryPart.updateMany.mockResolvedValue({ count: 1 })
})

describe('low stock', () => {
  const fee = {
    id: 'fee',
    name: 'Consumables fee',
    partNumber: null,
    quantity: 0,
    minQuantity: 5,
    unit: null,
    lowStockAlertedAt: null,
  }

  it('never counts an untracked part as low, though a counted one at zero is', () => {
    expect(isLow({ ...fee, trackStock: false })).toBe(false)
    expect(isLow({ ...fee, trackStock: false }, 10)).toBe(false)
    expect(isLow({ ...fee, trackStock: true })).toBe(true)
  })

  it('sends no alert for it', () => {
    const { newlyLow } = decideLowStockAlerts([{ ...fee, trackStock: false }], 10)
    expect(newlyLow).toEqual([])
  })
})

describe('stock value', () => {
  it('reads only the parts that are counted', async () => {
    m.inventoryPart.findMany.mockResolvedValue([])
    await getInventoryReport()
    expect(m.inventoryPart.findMany.mock.calls[0][0].where).toMatchObject({
      organizationId: ORG,
      trackStock: true,
    })
  })
})

describe('turning stock tracking off', () => {
  it('takes a negative quantity to zero, notes why in the ledger, and clears the low-stock flag', async () => {
    m.inventoryPart.findFirst.mockResolvedValue({ id: 'supplies', trackStock: true })
    // The part stood at -40.
    m.$queryRaw.mockResolvedValue([{ quantity: 0, delta: 40 }])

    const result = await updateInventoryPart({ id: 'supplies', trackStock: false, quantity: 12 })

    expect(result.success).toBe(true)
    expect(m.stockMovement.create).toHaveBeenCalledTimes(1)
    expect(m.stockMovement.create.mock.calls[0][0].data).toMatchObject({
      inventoryPartId: 'supplies',
      organizationId: ORG,
      reason: 'stock_tracking_off',
      delta: 40,
      quantityAfter: 0,
      userId: 'user-1',
    })
    expect(m.inventoryPart.updateMany.mock.lastCall[0].data).toMatchObject({
      trackStock: false,
      quantity: 0,
      lowStockAlertedAt: null,
    })
  })

  it('notes it in the ledger even when the part already stood at zero', async () => {
    m.inventoryPart.findFirst.mockResolvedValue({ id: 'fee', trackStock: true })
    m.$queryRaw.mockResolvedValue([{ quantity: 0, delta: 0 }])

    await updateInventoryPart({ id: 'fee', trackStock: false })

    expect(m.stockMovement.create).toHaveBeenCalledTimes(1)
    expect(m.stockMovement.create.mock.calls[0][0].data).toMatchObject({
      reason: 'stock_tracking_off',
      delta: 0,
      quantityAfter: 0,
    })
  })

  it('writes no ledger entry for a part that was already uncounted, and keeps it at zero', async () => {
    m.inventoryPart.findFirst.mockResolvedValue({ id: 'fee', trackStock: false })

    // A tab opened before the switch existed still sends a quantity.
    await updateInventoryPart({ id: 'fee', name: 'Consumables', quantity: 7 })

    expect(m.$queryRaw).not.toHaveBeenCalled()
    expect(m.stockMovement.create).not.toHaveBeenCalled()
    expect(m.inventoryPart.updateMany.mock.lastCall[0].data).toMatchObject({ quantity: 0 })
  })

  it('leaves a counted part counted when the switch is not sent', async () => {
    m.inventoryPart.findFirst.mockResolvedValue({ id: 'filter', trackStock: true, quantity: 5 })
    m.$queryRaw.mockResolvedValue([{ quantity: 7, delta: 2 }])

    await updateInventoryPart({ id: 'filter', quantity: 7 })

    // The typed count is a change of stock like any other, with its entry.
    expect(m.stockMovement.create).toHaveBeenCalledTimes(1)
    expect(m.stockMovement.create.mock.calls[0][0].data).toMatchObject({
      reason: 'manual_adjustment',
      delta: 2,
      quantityAfter: 7,
    })
    const data = m.inventoryPart.updateMany.mock.lastCall[0].data
    expect(data).not.toHaveProperty('quantity')
    expect(data).not.toHaveProperty('lowStockAlertedAt')
  })
})

describe('the purchase tax in a cost', () => {
  it('is no longer known when a page that does not send it saves a new cost', async () => {
    m.inventoryPart.findFirst.mockResolvedValue({ id: 'filter', trackStock: true, unitCost: 42.8 })

    await updateInventoryPart({ id: 'filter', unitCost: 50 })
    expect(m.inventoryPart.updateMany.mock.lastCall[0].data).toMatchObject({
      unitCost: 50,
      costTaxPercent: null,
    })

    await updateInventoryPart({ id: 'filter', name: 'Oil filter', unitCost: 42.8 })
    expect(m.inventoryPart.updateMany.mock.lastCall[0].data).not.toHaveProperty('costTaxPercent')
  })
})

describe('an untracked part', () => {
  it('is created with no stock, whatever quantity came with it', async () => {
    m.inventoryPart.create.mockResolvedValue({ id: 'fee', name: 'Consumables fee' })

    await createInventoryPart({ name: 'Consumables fee', trackStock: false, quantity: 3 })

    expect(m.inventoryPart.create.mock.calls[0][0].data).toMatchObject({
      trackStock: false,
      quantity: 0,
    })
  })

  it('refuses stock added from a barcode scan', async () => {
    m.inventoryPart.findFirst.mockResolvedValue({ id: 'fee', trackStock: false, quantity: 0 })

    const result = await adjustInventoryStock({ id: 'fee', adjustment: 5 })

    expect(result.success).toBe(false)
    expect(m.$queryRaw).not.toHaveBeenCalled()
  })

  it('refuses the scan when tracking was switched off while it was being added', async () => {
    // Counted when the scan read it, uncounted by the time it wrote.
    m.inventoryPart.findFirst
      .mockResolvedValueOnce({ id: 'fee', trackStock: true, quantity: 0 })
      .mockResolvedValueOnce({ id: 'fee', trackStock: false, quantity: 0 })
    m.$queryRaw.mockResolvedValue([])

    const result = await adjustInventoryStock({ id: 'fee', adjustment: 5 })

    expect(result.success).toBe(false)
    expect(m.stockMovement.createMany).not.toHaveBeenCalled()
  })
})
