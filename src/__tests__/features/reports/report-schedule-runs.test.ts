/**
 * Running a report schedule: who the report goes to, what a manual send
 * leaves alone, that overlapping runs send it once, and which day of the
 * month it runs next.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }))
vi.mock('@/lib/email', () => ({ sendOrgMail: vi.fn(), getOrgFromAddress: vi.fn() }))
// The PDF side is not under test: keep the element so its props can be read.
vi.mock('@react-pdf/renderer', () => ({ renderToBuffer: vi.fn() }))
vi.mock('@/features/vehicles/Components/invoice-pdf/fonts', () => ({
  pdfFontsReady: async () => undefined,
}))
vi.mock('@/features/reports/Components/ReportPDF', () => ({ ReportPDF: () => null }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Europe/Oslo' }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    appSetting: { findMany: vi.fn() },
    organization: { findUnique: vi.fn() },
    organizationMember: { findMany: vi.fn() },
    serviceRecord: { findMany: vi.fn() },
    customer: { findMany: vi.fn() },
    reportSchedule: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { processOneSchedule } from '@/lib/cron/report-schedules'
import { db } from '@/lib/db'
import { getOrgFromAddress, sendOrgMail } from '@/lib/email'
import { renderToBuffer } from '@react-pdf/renderer'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

const ORG = 'org-1'
/** The people with an account, and the workshops they are in today. */
const USERS = [
  { id: 'user-1', name: 'Kari', email: 'kari@example.com', orgs: [ORG] },
  { id: 'user-2', name: 'Per', email: 'per@example.com', orgs: [ORG, 'org-2'] },
  { id: 'left', name: 'Nils', email: 'nils@example.com', orgs: ['org-2'] },
]

const schedule = (over: Record<string, unknown> = {}) => ({
  id: 'sched-1',
  name: 'Weekly',
  frequency: 'weekly',
  dateRange: 'last7d',
  sections: '[]',
  recipients: JSON.stringify(['user-1', 'user-2']),
  organizationId: ORG,
  nextRunDate: new Date('2026-07-01T06:00:00Z'),
  endDate: null as Date | null,
  isActive: true,
  createdAt: new Date('2026-05-06T10:00:00Z'),
  ...over,
})

const updated = () => vi.mocked(db.reportSchedule.update).mock.calls[0]?.[0].data as Any
const mailedTo = () => vi.mocked(sendOrgMail).mock.calls.map(([, mail]) => mail.to)

beforeEach(() => {
  vi.resetAllMocks()
  // 08:00 on Wednesday 1 July in Oslo.
  vi.useFakeTimers({ now: new Date('2026-07-01T06:00:00Z'), toFake: ['Date'] })
  vi.mocked(getCachedSession).mockResolvedValue({ user: { id: 'user-1', email: 'k@x.no' } } as Any)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: ORG,
    role: 'owner',
    roleId: null,
    customRole: null,
  } as Any)
  vi.mocked(renderToBuffer).mockResolvedValue(Buffer.from('pdf') as Any)
  vi.mocked(getOrgFromAddress).mockResolvedValue('Shop <shop@example.com>')
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as Any)
  vi.mocked(db.user.findMany).mockImplementation((async ({ where }: Any) =>
    USERS.filter(
      (u) =>
        where.id.in.includes(u.id) &&
        (!where.organizationMembers ||
          u.orgs.includes(where.organizationMembers.some.organizationId))
    )) as Any)
  vi.mocked(db.organizationMember.findMany).mockImplementation((async ({ where }: Any) =>
    USERS.filter(
      (u) => u.orgs.includes(where.organizationId) && where.userId.in.includes(u.id)
    ).map((u) => ({ userId: u.id }))) as Any)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([])
  vi.mocked(db.organization.findUnique).mockResolvedValue({ name: 'Shop' } as Any)
  vi.mocked(db.serviceRecord.findMany).mockResolvedValue([])
  vi.mocked(db.customer.findMany).mockResolvedValue([])
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('cancelled jobs', () => {
  it('are left out of every section the reports screen leaves them out of', async () => {
    await processOneSchedule(
      schedule({
        sections: JSON.stringify([
          'services',
          'customers',
          'technicians',
          'jobAnalytics',
          'retention',
        ]),
      })
    )
    const jobs = vi.mocked(db.serviceRecord.findMany).mock.calls.map(([q]) => q?.where)
    const nested = vi
      .mocked(db.customer.findMany)
      .mock.calls.map(([q]) => (q as Any).select.vehicles.select.serviceRecords.where)
    expect(jobs).toHaveLength(3)
    expect(nested).toHaveLength(2)
    for (const where of [...jobs, ...nested]) {
      expect(where).toMatchObject({ status: { not: 'cancelled' } })
    }
  })
})
