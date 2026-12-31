/**
 * A storage location with tires on its shelves is not deleted: it used to be
 * hidden for good together with its shelves, while the tires stayed on them.
 * A set typed in by mistake is deleted from its shelf without a false
 * check-out first.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  tireWarehouse: { findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
  tireLocation: { findFirst: vi.fn(), delete: vi.fn() },
  tireSet: { findFirst: vi.fn(), delete: vi.fn() },
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({ user: { id: 'user-1' } })),
  getCachedMembership: vi.fn(async () => ({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  })),
}))
vi.mock('next-intl/server', async () => {
  const { useTranslations } = await import('next-intl')
  return { getTranslations: async (ns: string) => useTranslations(ns as never) }
})
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(), auditDetails: vi.fn() }))
vi.mock('@/features/tire-hotel/Lib/tireHotelSettings', () => ({
  requireTireHotel: vi.fn(),
  getTireHotelSettings: vi.fn(),
}))
vi.mock('@/lib/files/manager', () => ({ releaseFiles: vi.fn() }))
vi.mock('@/lib/files/collect', () => ({ tireSetFileUrls: vi.fn(async () => []) }))

import { deleteLocation, deleteWarehouse } from '@/features/tire-hotel/Actions/storageActions'
import { deleteTireSet } from '@/features/tire-hotel/Actions/tireSetActions'

beforeEach(() => {
  vi.clearAllMocks()
  db.user.findUnique.mockResolvedValue({ isSuperAdmin: false })
})

describe('deleting where tires are stored', () => {
  it('keeps a location that still has tires, and says how many', async () => {
    db.tireWarehouse.findFirst.mockResolvedValue({
      id: 'w-1',
      name: 'Container 2',
      locations: [{ tireSets: [{ quantity: 4 }] }, { tireSets: [{ quantity: 2 }] }],
    })

    const result = await deleteWarehouse('w-1')

    expect(result.success).toBe(false)
    expect(result.error).toBe('There are still 6 tires here. Move them or check them out first.')
    expect(db.tireWarehouse.update).not.toHaveBeenCalled()
    expect(db.tireWarehouse.delete).not.toHaveBeenCalled()
  })

  it('deletes an empty location', async () => {
    db.tireWarehouse.findFirst.mockResolvedValue({
      id: 'w-1',
      name: 'Container 2',
      locations: [{ tireSets: [] }],
    })

    expect((await deleteWarehouse('w-1')).success).toBe(true)
    expect(db.tireWarehouse.delete).toHaveBeenCalledWith({ where: { id: 'w-1' } })
  })

  it('says the same about a single shelf', async () => {
    db.tireLocation.findFirst.mockResolvedValue({
      id: 'l-1',
      code: 'A-1',
      tireSets: [{ quantity: 1 }],
    })

    const result = await deleteLocation('l-1')

    expect(result.error).toBe('There is still 1 tire here. Move it or check it out first.')
    expect(db.tireLocation.delete).not.toHaveBeenCalled()
  })
})

describe('deleting a tire set', () => {
  it('does not ask for a check-out first', async () => {
    db.tireSet.findFirst.mockResolvedValue({ id: 's-1', reference: 'T-1', status: 'stored' })

    expect((await deleteTireSet('s-1')).success).toBe(true)
    expect(db.tireSet.delete).toHaveBeenCalledWith({ where: { id: 's-1' } })
  })
})
