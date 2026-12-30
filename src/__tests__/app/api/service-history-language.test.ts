/**
 * @vitest-environment node
 *
 * The service history a workshop prints for a vehicle, in the workshop's
 * language. The kind of job and its status came out as the English words the
 * database stores ("Waiting-parts"), and the mileage was grouped the English
 * way.
 */
import { extractText, getDocumentProxy } from 'unpdf'
import { describe, expect, it, vi } from 'vitest'

const job = (over: Record<string, unknown>) => ({
  id: String(over.title),
  type: 'repair',
  customStatus: null,
  serviceDate: new Date('2026-08-14T10:00:00Z'),
  mileage: 98200,
  techName: null,
  invoiceNumber: null,
  cost: 0,
  totalAmount: 100,
  partItems: [],
  laborItems: [],
  ...over,
})

vi.mock('@/lib/get-auth-context', () => ({
  getAuthContext: async () => ({ organizationId: 'org', userId: 'user' }),
}))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'nb' }))
vi.mock('@/lib/features', () => ({ getFeatures: async () => ({ brandingRemoved: true }) }))
vi.mock('@/lib/db', () => ({
  db: {
    vehicle: {
      findFirst: async () => ({
        id: 'veh',
        make: 'Volvo',
        model: 'V60',
        year: 2019,
        vin: null,
        hsn: null,
        tsn: null,
        licensePlate: null,
        mileage: 105866,
        customer: null,
      }),
    },
    appSetting: { findMany: async () => [{ key: 'workshop.unitSystem', value: 'metric' }] },
    organization: { findUnique: async () => ({ name: 'Shop' }) },
    serviceRecord: {
      findMany: async () => [
        job({ title: 'A', status: 'waiting-parts' }),
        job({ title: 'B', status: 'cancelled', type: 'maintenance' }),
        job({ title: 'D', status: 'scheduled', type: 'inspection' }),
        job({ title: 'C', status: 'in-progress', customStatus: { name: 'Klar til henting' } }),
      ],
    },
  },
}))

import { GET } from '@/app/api/protected/vehicles/[id]/service-history-pdf/route'

describe('the service history of a Norwegian workshop', () => {
  it('names jobs, statuses and mileage in Norwegian', async () => {
    const res = await GET(new Request('http://app.test/'), {
      params: Promise.resolve({ id: 'veh' }),
    })
    const pdf = await getDocumentProxy(new Uint8Array(await res.arrayBuffer()))
    const text = (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, ' ')

    expect(text).toContain('Reparasjon')
    expect(text).toContain('Venter på deler')
    expect(text).toContain('Vedlikehold')
    expect(text).toContain('Kansellert')
    expect(text).toContain('Planlagt')
    expect(text).toContain('Klar til henting')
    expect(text).toContain('Kilometerstand: 105 866 km')
    expect(text).toContain('98 200')
  })
})
