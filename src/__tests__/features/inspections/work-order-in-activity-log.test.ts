/**
 * A work order raised from an inspection is named in the activity log by its
 * number, as every other new work order is, not by the id the database gave it.
 */
import { expect, it, vi } from 'vitest'

const { db, logged } = vi.hoisted(() => ({
  logged: vi.fn(),
  db: {
    inspection: { findFirst: vi.fn() },
    appSetting: { findUnique: vi.fn(async () => null) },
    serviceRecord: { update: vi.fn() },
    serviceLabor: { createMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (
    fn: (ctx: { organizationId: string; userId: string }) => Promise<unknown>,
    options: { audit: (event: { result: unknown }) => unknown }
  ) => {
    const data = await fn({ organizationId: 'org', userId: 'user' })
    logged(options.audit({ result: data }))
    return { success: true, data }
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'en' }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'UTC' }))
vi.mock('@/lib/files/manager', () => ({ releaseFiles: vi.fn() }))
vi.mock('@/lib/files/collect', () => ({ inspectionFileUrls: vi.fn(async () => []) }))
vi.mock('@/features/settings/Lib/loadTaxApplies', () => ({
  loadTaxApplies: async () => ({ labor: true, parts: true }),
}))
vi.mock('@/features/vehicles/Lib/vehicleReading', () => ({
  applyJobReading: vi.fn(),
  jobReadingDate: () => new Date(0),
  lockJobReading: vi.fn(),
}))
vi.mock('@/features/vehicles/Lib/retotalServiceRecord', () => ({ retotalServiceRecord: vi.fn() }))
vi.mock('@/features/vehicles/Lib/createDraftRecord', () => ({
  createDraftRecord: async () => ({ id: 'cmx-internal-id', invoiceNumber: '2026-1004' }),
}))

import { createWorkOrderFromInspection } from '@/features/inspections/Actions/inspectionActions'

it('names the new work order by its number', async () => {
  db.$transaction.mockImplementation(async (write: (tx: typeof db) => unknown) => write(db))
  db.inspection.findFirst.mockResolvedValue({
    id: 'insp-1',
    createdAt: new Date('2026-10-01T10:00:00Z'),
    mileage: null,
    technicianId: null,
    vehicle: { id: 'veh-1', customer: null },
    template: { name: 'Annual test' },
    items: [],
  })

  await createWorkOrderFromInspection('insp-1')

  expect(logged).toHaveBeenCalledWith(
    expect.objectContaining({
      details: { key: 'service_createFromInspection', params: { ref: '2026-1004' } },
    })
  )
})
