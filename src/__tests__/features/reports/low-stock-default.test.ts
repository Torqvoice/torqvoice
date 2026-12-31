/**
 * The low stock table in the inventory report, on screen and by email, lists
 * the parts the inventory page calls low: a part without a reorder point of
 * its own is held to the workshop's default from Settings.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/email', () => ({ sendOrgMail: vi.fn(), getOrgFromAddress: vi.fn() }))
// The PDF side is not under test: keep the element so its props can be read.
vi.mock('@react-pdf/renderer', () => ({ renderToBuffer: vi.fn(async () => Buffer.from('pdf')) }))
vi.mock('@/features/vehicles/Components/invoice-pdf/fonts', () => ({
  pdfFontsReady: async () => undefined,
}))
vi.mock('@/features/reports/Components/ReportPDF', () => ({ ReportPDF: () => null }))
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'en' }))
// The emailed report writes its own words, with the real translator.
vi.unmock('next-intl')
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Europe/Oslo' }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    appSetting: { findFirst: vi.fn(), findMany: vi.fn() },
    organization: { findUnique: vi.fn() },
    organizationMember: { findMany: vi.fn() },
    inventoryPart: { findMany: vi.fn() },
    reportSchedule: { update: vi.fn(), updateMany: vi.fn() },
  },
}))

import { getInventoryReport } from '@/features/reports/Actions/reportActions'
import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { processOneSchedule } from '@/lib/cron/report-schedules'
import { db } from '@/lib/db'
import { renderToBuffer } from '@react-pdf/renderer'

const m = db as any

const part = (name: string, quantity: number, minQuantity: number) => ({
  id: name,
  name,
  partNumber: null,
  quantity,
  unit: null,
  unitCost: 10,
  sellPrice: 20,
  minQuantity,
})

const LOW = [
  // No reorder point of its own: low by the default of 5, and it says so.
  { name: 'Oil filter', minQuantity: 5 },
  { name: 'Wiper', minQuantity: 10 },
]

beforeEach(() => {
  vi.mocked(getCachedSession).mockResolvedValue({ user: { id: 'u1', email: 'k@x.no' } } as any)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  } as any)
  m.user.findUnique.mockResolvedValue({ isSuperAdmin: false })
  m.user.findMany.mockResolvedValue([{ id: 'u1', email: 'k@x.no' }])
  m.organizationMember.findMany.mockResolvedValue([{ userId: 'u1' }])
  m.organization.findUnique.mockResolvedValue({ name: 'Shop' })
  m.appSetting.findMany.mockResolvedValue([])
  m.appSetting.findFirst.mockResolvedValue({ value: '5' })
  m.inventoryPart.findMany.mockResolvedValue([
    part('Oil filter', 2, 0),
    part('Brake pad', 4, 3),
    part('Wiper', 9, 10),
    part('Bulb', 40, 0),
  ])
})

describe('low stock in the inventory report', () => {
  it('counts parts under the default reorder point on screen', async () => {
    const { data } = await getInventoryReport()
    expect(data?.lowStock).toMatchObject(LOW)
    expect(data?.lowStock).toHaveLength(LOW.length)
  })

  it('counts them in the report sent by email too', async () => {
    await processOneSchedule({
      id: 's1',
      name: 'Weekly',
      frequency: 'weekly',
      dateRange: 'last7d',
      sections: '["inventory"]',
      recipients: '["u1"]',
      organizationId: 'org-1',
      nextRunDate: new Date('2026-07-01T06:00:00Z'),
      endDate: null,
      createdAt: new Date('2026-05-06T10:00:00Z'),
    } as any)
    const element = vi.mocked(renderToBuffer).mock.calls[0][0] as any
    expect(element.props.inventoryData.lowStock).toMatchObject(LOW)
    expect(element.props.inventoryData.lowStock).toHaveLength(LOW.length)
  })
})
