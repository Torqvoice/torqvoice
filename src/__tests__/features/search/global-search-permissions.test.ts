/**
 * The search palette opens for anyone with a dashboard, and finds only the
 * kinds of record their role may read. It used to hand a role without access
 * to customers, quotes or jobs all of them, email addresses and phone numbers
 * included.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('@/lib/workshop-timezone', () => ({
  workshopTimeZone: vi.fn(async () => 'Pacific/Auckland'),
}))
vi.mock('@/features/tire-hotel/Lib/tireHotelSettings', () => ({
  isTireHotelEnabled: vi.fn(async () => true),
}))
// No fleet number either, as for every workshop that has not switched it on.
vi.mock('@/features/vehicles/Lib/fleetNumberSetting', async (original) => ({
  ...(await original<typeof import('@/features/vehicles/Lib/fleetNumberSetting')>()),
  isFleetNumberEnabled: vi.fn(async () => false),
}))
// Nor equipment.
vi.mock('@/features/equipment/Lib/equipmentGate.server', () => ({
  equipmentEnabled: vi.fn(async () => false),
}))
vi.mock('@/features/vehicles/Lib/typeKeySetting', () => ({
  isTypeKeyEnabled: vi.fn(async () => false),
}))
// The Reference / PO field is off here, as it is for every workshop that has
// not asked for it; the rest of the module is the real one.
vi.mock('@/features/customer-reference/Lib/referenceSetting', async (original) => ({
  ...(await original<typeof import('@/features/customer-reference/Lib/referenceSetting')>()),
  isCustomerReferenceEnabled: vi.fn(async () => false),
}))
vi.mock('@/features/inventory/Lib/tagSearch.server', () => ({
  partIdsWithTagContaining: vi.fn(async () => []),
}))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
    vehicle: { findMany: vi.fn() },
    customer: { findMany: vi.fn() },
    serviceRecord: { findMany: vi.fn() },
    inventoryPart: { findMany: vi.fn() },
    quote: { findMany: vi.fn() },
    reminder: { findMany: vi.fn() },
    inspection: { findMany: vi.fn() },
    tireSet: { findMany: vi.fn() },
    appointment: { findMany: vi.fn() },
  },
}))

import { isTireHotelEnabled } from '@/features/tire-hotel/Lib/tireHotelSettings'
import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { getRecentCustomers, globalSearch } from '@/features/search/Actions/searchActions'

const ORG = 'org-a'

const car = { id: 'car', make: 'Audi', model: 'A6', year: 2012, licensePlate: 'EK12345' }

function signInAs(role: 'owner' | 'member', ...subjects: string[]) {
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: ORG,
    role,
    roleId: role === 'member' ? 'role-1' : null,
    customRole:
      role === 'member'
        ? {
            isAdmin: false,
            permissions: ['dashboard', ...subjects].map((subject) => ({ action: 'read', subject })),
          }
        : null,
  } as never)
}

/** The kinds of record a search came back with. */
async function kindsFound() {
  const result = await globalSearch('audi')
  expect(result.success).toBe(true)
  return Object.entries(result.data ?? {})
    .filter(([, rows]) => rows.length > 0)
    .map(([kind]) => kind)
    .sort()
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(isTireHotelEnabled).mockResolvedValue(true)
  vi.mocked(getCachedSession).mockResolvedValue({
    user: { id: 'user-a', email: 'a@x.com' },
  } as never)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
  vi.mocked(db.auditLog.create).mockResolvedValue({} as never)
  vi.mocked(db.appointment.findMany).mockResolvedValue([] as never)
  for (const model of [
    db.vehicle,
    db.serviceRecord,
    db.inventoryPart,
    db.quote,
    db.reminder,
    db.inspection,
    db.tireSet,
  ]) {
    vi.mocked(model.findMany).mockResolvedValue([{ id: 'row' }] as never)
  }
  vi.mocked(db.customer.findMany).mockResolvedValue([
    { id: 'cust', name: 'Alex', email: 'alex@example.com', phone: '555-0100', vehicles: [car] },
  ] as never)
})

describe('what the search palette finds for a role', () => {
  it('is everything for an owner', async () => {
    signInAs('owner')
    expect(await kindsFound()).toEqual([
      'customers',
      'inspections',
      'parts',
      'quotes',
      'reminders',
      'services',
      'tireSets',
      'vehicles',
    ])
  })

  it.each([
    [[], []],
    [['customers'], ['customers']],
    [['vehicles'], ['reminders', 'vehicles']],
    [['services'], ['services']],
    // The list of jobs, but not a job: a result would open on a refusal.
    [['work_orders'], []],
    [['quotes'], ['quotes']],
    [['inventory'], ['parts']],
    [['inspections'], ['inspections']],
    [['tire_hotel'], ['tireSets']],
  ])('with read access to %j is %j', async (subjects, kinds) => {
    signInAs('member', ...subjects)
    expect(await kindsFound()).toEqual(kinds)
  })

  it('lists the vehicles of a customer only for a role that may read vehicles', async () => {
    signInAs('member', 'customers')
    expect((await globalSearch('alex')).data?.customers[0].vehicles).toEqual([])
    signInAs('member', 'customers', 'vehicles')
    expect((await globalSearch('alex')).data?.customers[0].vehicles).toEqual([car])
  })
})

describe('the customers offered before anything is typed', () => {
  it('are left out for a role that may not read customers', async () => {
    signInAs('member')
    expect(await getRecentCustomers()).toMatchObject({ success: true, data: [] })
    signInAs('member', 'customers')
    expect((await getRecentCustomers()).data).toHaveLength(1)
  })
})
