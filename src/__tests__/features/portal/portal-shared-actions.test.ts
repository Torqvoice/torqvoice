/**
 * What the portal's shared reads hand the pages: a vehicle the workshop
 * archived is gone for the customer, and an invoice in the list carries the
 * day it is due, so the page needs no second lookup.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const vehicles = [
  { id: 'kept', customerId: 'c1', organizationId: 'org1', isArchived: false },
  { id: 'archived', customerId: 'c1', organizationId: 'org1', isArchived: true },
  { id: 'theirs', customerId: 'c2', organizationId: 'org1', isArchived: false },
]

/** A job saved with its cost only, as an old or imported one is: the total is 0. */
const priced = vi.hoisted(() => ({
  totalAmount: 0,
  cost: 500,
  taxRate: 0,
  taxInclusive: false,
  discountType: null,
  discountValue: 0,
  partItems: [],
  laborItems: [],
}))

const request = {
  id: 'req1',
  description: 'The brakes squeal',
  preferredDate: null,
  preferredTime: null,
  attachments: [],
  status: 'converted',
  adminNotes: 'Paid late twice, ask for a deposit\nWork Order: job1',
  createdAt: new Date('2026-11-10T09:00:00Z'),
  vehicle: { make: 'Volvo', model: 'V60' },
}

// The Reference / PO field is off here, as it is for every workshop that has
// not asked for it; the rest of the module is the real one.
vi.mock('@/features/customer-reference/Lib/referenceSetting', async (original) => ({
  ...(await original<typeof import('@/features/customer-reference/Lib/referenceSetting')>()),
  isCustomerReferenceEnabled: vi.fn(async () => false),
  notAwaitingReference: vi.fn(async () => ({})),
  invoiceHeldFromCustomer: vi.fn(async () => false),
  heldFromCustomerIds: vi.fn(async () => new Set<string>()),
}))

vi.mock('@/lib/db', () => ({
  db: {
    vehicle: {
      findMany: vi.fn(async () => [{ id: 'kept' }]),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const found = vehicles.find((row) =>
          Object.entries(where).every(([key, value]) => row[key as keyof typeof row] === value)
        )
        return found
          ? {
              ...found,
              make: 'Volvo',
              model: 'V60',
              soldReportedAt: null,
              serviceRecords: [
                { id: 'billed', status: 'completed', ...priced },
                { id: 'held', status: 'completed', ...priced },
                { id: 'open', status: 'in-progress', ...priced },
              ],
            }
          : null
      }),
    },
    appSetting: { findMany: vi.fn(async () => []) },
    serviceRecord: { findMany: vi.fn(async () => []) },
    serviceRequest: {
      // Hands back the columns that were asked for, as the database does.
      findMany: vi.fn(async ({ select }: { select: Record<string, unknown> }) => [
        Object.fromEntries(Object.entries(request).filter(([key]) => select[key])),
      ]),
    },
  },
}))
vi.mock('@/lib/customer-session', () => ({
  getCustomerSession: vi.fn(async () => ({ customerId: 'c1', organizationId: 'org1' })),
}))
// No fleet number either, as for every workshop that has not switched it on.
vi.mock('@/features/vehicles/Lib/fleetNumberSetting', async (original) => ({
  ...(await original<typeof import('@/features/vehicles/Lib/fleetNumberSetting')>()),
  isFleetNumberEnabled: vi.fn(async () => false),
}))
vi.mock('@/features/vehicles/Lib/typeKeySetting', () => ({
  gateTypeKey: (vehicle: unknown) => vehicle,
  isTypeKeyEnabled: async () => false,
}))

// Which links can still be opened has its own test, with the share links.
vi.mock('@/lib/share-link.server', () => ({
  openInvoiceLinkIds: vi.fn(async () => new Set<string>()),
}))

import {
  getPortalInvoices,
  getPortalServiceRequests,
  getPortalVehicleDetail,
} from '@/features/portal/Actions/portalActions'
import { heldFromCustomerIds } from '@/features/customer-reference/Lib/referenceSetting'
import { db } from '@/lib/db'
import { openInvoiceLinkIds } from '@/lib/share-link.server'

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('one vehicle in the portal', () => {
  it("opens the customer's own vehicle", async () => {
    const result = await getPortalVehicleDetail('kept')
    expect(result.success).toBe(true)
    expect(result.data).toMatchObject({ id: 'kept', soldReportedAt: null })
  })

  it('does not find a vehicle the workshop archived', async () => {
    expect(await getPortalVehicleDetail('archived')).toEqual({
      success: false,
      error: 'Vehicle not found',
    })
  })

  it('marks a finished job still waiting for its reference / PO as held, and only that one', async () => {
    vi.mocked(heldFromCustomerIds).mockResolvedValueOnce(new Set(['held']))
    const result = await getPortalVehicleDetail('kept')
    expect(heldFromCustomerIds).toHaveBeenCalledWith('org1', ['billed', 'held'])
    expect(result.data?.serviceRecords).toEqual([
      expect.objectContaining({ id: 'billed', invoiceHeld: false }),
      expect.objectContaining({ id: 'held', invoiceHeld: true }),
      expect.objectContaining({ id: 'open', invoiceHeld: false }),
    ])
  })

  it("asks only for this customer's jobs and inspections, not the previous owner's", async () => {
    vi.mocked(db.appSetting.findMany).mockResolvedValueOnce([
      { value: JSON.stringify({ sellers: 'c2', mine: 'c1' }) },
    ] as never)
    await getPortalVehicleDetail('kept')
    const select = vi.mocked(db.vehicle.findFirst).mock.calls[0][0]?.select
    expect(select?.serviceRecords).toMatchObject({
      where: { OR: [{ customerId: 'c1' }, { customerId: null, vehicle: { customerId: 'c1' } }] },
    })
    expect(select?.inspections).toMatchObject({
      where: {
        OR: [
          { id: { in: ['mine'] } },
          { id: { notIn: ['sellers'] }, vehicle: { customerId: 'c1' } },
        ],
      },
    })
  })

  it("does not find another customer's vehicle", async () => {
    expect((await getPortalVehicleDetail('theirs')).success).toBe(false)
  })
})

describe('what the portal says an invoice comes to', () => {
  const row = (id: string) => ({ id, publicToken: `tok-${id}`, payments: [], ...priced })

  it('names the same amount as the invoice when the saved total is 0', async () => {
    vi.mocked(db.serviceRecord.findMany).mockResolvedValueOnce([row('old')] as never)
    const invoices = (await getPortalInvoices()).data
    expect(invoices?.[0].totalAmount).toBe(500)
    // Worked out here; what it was worked out from stays with the workshop.
    expect(invoices?.[0]).not.toHaveProperty('cost')
    expect(invoices?.[0]).not.toHaveProperty('partItems')

    const vehicle = (await getPortalVehicleDetail('kept')).data
    expect(vehicle?.serviceRecords[0].totalAmount).toBe(500)
    expect(vehicle?.serviceRecords[0]).not.toHaveProperty('cost')
  })

  it('hands out the link to pay through only while it can be opened', async () => {
    vi.mocked(openInvoiceLinkIds).mockResolvedValueOnce(new Set(['open']))
    vi.mocked(db.serviceRecord.findMany).mockResolvedValueOnce([
      row('open'),
      row('expired'),
    ] as never)
    const invoices = (await getPortalInvoices()).data
    expect(openInvoiceLinkIds).toHaveBeenCalledWith('org1', ['open', 'expired'])
    expect(invoices?.map((i) => i.publicToken)).toEqual(['tok-open', null])
  })
})

describe('the invoices in the portal', () => {
  it('carry the invoice date and the day they are due', async () => {
    await getPortalInvoices()
    const query = vi.mocked(db.serviceRecord.findMany).mock.calls[0][0]
    expect(query?.select).toMatchObject({ invoiceDate: true, invoiceDueDate: true })
    expect(query?.where).toMatchObject({
      organizationId: 'org1',
      status: { in: ['completed', 'cancelled'] },
    })
  })
})

describe('the service requests in the portal', () => {
  it("never carry the workshop's internal notes", async () => {
    const result = await getPortalServiceRequests()
    expect(result.data).toEqual([expect.objectContaining({ description: 'The brakes squeal' })])
    expect(JSON.stringify(result.data)).not.toMatch(/deposit|Work Order/)
  })
})
