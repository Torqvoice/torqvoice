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
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'nb' }))
// The words themselves are under test, so they come from the real files.
vi.unmock('next-intl')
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

import {
  createReportSchedule,
  sendReportNow,
  updateReportSchedule,
} from '@/features/report-schedule/Actions/reportScheduleActions'
import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { processDueReportSchedules, processOneSchedule } from '@/lib/cron/report-schedules'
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

describe('who a report goes to', () => {
  it('is not emailed to someone who has left the workshop', async () => {
    await processOneSchedule(schedule({ recipients: JSON.stringify(['user-1', 'left']) }))
    expect(mailedTo()).toEqual(['kari@example.com'])
  })

  const input = { frequency: 'weekly', sections: ['revenue'] }

  it('keeps only people in the workshop when a schedule is made', async () => {
    vi.mocked(db.reportSchedule.create).mockResolvedValue({ id: 'sched-1' } as Any)

    const result = await createReportSchedule({ ...input, recipients: ['left', 'user-2'] })
    expect(result.success).toBe(true)
    expect(vi.mocked(db.reportSchedule.create).mock.calls[0][0].data.recipients).toBe('["user-2"]')

    const nobody = await createReportSchedule({ ...input, recipients: ['left'] })
    expect(nobody).toMatchObject({ success: false, error: 'Select at least one recipient' })
    expect(db.reportSchedule.create).toHaveBeenCalledTimes(1)
  })

  it('drops someone who has left when a schedule is saved again', async () => {
    vi.mocked(db.reportSchedule.findFirst).mockResolvedValue(schedule() as Any)
    vi.mocked(db.reportSchedule.update).mockResolvedValue({ id: 'sched-1' } as Any)

    const result = await updateReportSchedule({
      ...input,
      id: 'sched-1',
      recipients: ['user-1', 'left'],
    })
    expect(result.success).toBe(true)
    expect(updated().recipients).toBe('["user-1"]')
  })
})

describe('the language of a report', () => {
  it("is the workshop's, in the email and in the PDF", async () => {
    vi.mocked(db.serviceRecord.findMany).mockResolvedValue([
      { type: 'maintenance', status: 'in-progress' },
    ] as Any)

    await processOneSchedule(schedule({ sections: '["services"]' }))

    const html = vi.mocked(sendOrgMail).mock.calls[0][1].html as string
    expect(html).toContain('Hei Kari,')
    expect(html).toContain('Rapporten for Shop ligger vedlagt')
    expect(html).not.toMatch(/Report period|Hi /)

    const { props } = vi.mocked(renderToBuffer).mock.calls[0][0] as Any
    expect(props.serviceData.byStatus).toEqual([{ status: 'Pågår', count: 1 }])
    expect(props.serviceData.byType).toEqual([{ type: 'Vedlikehold', count: 1 }])
    expect(props.labels.status).toBe('Status')
    expect(props.labels.totalServices).not.toBe('Total Services')
  })
})

describe('Send Now', () => {
  it('counts the send and leaves the schedule as it was, paused or not', async () => {
    vi.mocked(db.reportSchedule.findFirst).mockResolvedValue(schedule({ isActive: false }) as Any)

    const result = await sendReportNow('sched-1')

    expect(result.success).toBe(true)
    expect(mailedTo()).toEqual(['kari@example.com', 'per@example.com'])
    expect(updated()).toEqual({ lastRunAt: new Date(), runCount: { increment: 1 } })
  })

  it('is a success when the report reached somebody', async () => {
    vi.mocked(db.reportSchedule.findFirst).mockResolvedValue(schedule() as Any)
    vi.mocked(sendOrgMail).mockRejectedValueOnce(new Error('mailbox full'))
    expect((await sendReportNow('sched-1')).success).toBe(true)
    expect(updated().runCount).toEqual({ increment: 1 })
  })

  it('fails when no email could be sent, and is not counted', async () => {
    vi.mocked(db.reportSchedule.findFirst).mockResolvedValue(schedule() as Any)
    vi.mocked(sendOrgMail).mockRejectedValue(new Error('smtp down'))

    const result = await sendReportNow('sched-1')

    // No words of its own, so the screen says its translated "Failed to send".
    expect(result).toMatchObject({ success: false, error: '' })
    expect(db.reportSchedule.update).not.toHaveBeenCalled()
  })

  it('fails when everyone it was for has left', async () => {
    vi.mocked(db.reportSchedule.findFirst).mockResolvedValue(
      schedule({ recipients: '["left"]' }) as Any
    )
    expect((await sendReportNow('sched-1')).success).toBe(false)
  })
})

describe('the hourly run', () => {
  /** The schedules table as two servers see it at once: both read, then both write. */
  function table(row: ReturnType<typeof schedule>) {
    vi.mocked(db.reportSchedule.findMany).mockImplementation((async ({ where }: Any) =>
      row.isActive && row.nextRunDate <= where.nextRunDate.lte ? [{ ...row }] : []) as Any)
    vi.mocked(db.reportSchedule.updateMany).mockImplementation((async ({ where, data }: Any) => {
      if (!row.isActive || row.nextRunDate.getTime() !== where.nextRunDate.getTime())
        return { count: 0 }
      Object.assign(row, data)
      return { count: 1 }
    }) as Any)
    vi.mocked(db.reportSchedule.update).mockImplementation((async ({ data }: Any) => {
      const { runCount: _count, ...rest } = data
      Object.assign(row, rest)
      return row
    }) as Any)
    return row
  }

  it('emails a report once when two runs overlap', async () => {
    const row = table(schedule({ recipients: '["user-1"]' }))
    const processed = await Promise.all([processDueReportSchedules(), processDueReportSchedules()])
    expect(processed.reduce((a, b) => a + b, 0)).toBe(1)
    expect(sendOrgMail).toHaveBeenCalledTimes(1)
    expect(row.nextRunDate).toEqual(new Date('2026-07-08T06:00:00Z'))
  })

  it('tries a run that failed again an hour later', async () => {
    const row = table(schedule())
    vi.mocked(renderToBuffer).mockRejectedValueOnce(new Error('no memory'))
    expect(await processDueReportSchedules()).toBe(0)
    expect(sendOrgMail).not.toHaveBeenCalled()

    vi.setSystemTime(new Date('2026-07-01T07:00:00Z'))
    expect(await processDueReportSchedules()).toBe(1)
    expect(row.nextRunDate).toEqual(new Date('2026-07-08T06:00:00Z'))
  })

  it('leaves a schedule paused while its report was going out paused', async () => {
    const row = table(schedule())
    vi.mocked(sendOrgMail).mockImplementation(async () => {
      row.isActive = false
    })
    await processDueReportSchedules()
    expect(row.isActive).toBe(false)
  })

  it('switches a schedule off when its next run is past its end date', async () => {
    const row = table(schedule({ endDate: new Date('2026-07-05T21:59:59.999Z') }))
    await processDueReportSchedules()
    expect(row.isActive).toBe(false)
  })
})

describe('the day of the month a report runs next', () => {
  async function next(now: string, over: Record<string, unknown>) {
    vi.setSystemTime(new Date(now))
    vi.mocked(db.reportSchedule.update).mockClear()
    await processOneSchedule(schedule({ frequency: 'monthly', ...over }))
    return updated().nextRunDate.toISOString()
  }
  const made = (day: string) => ({ createdAt: new Date(`${day}T10:00:00Z`) })

  it('goes back to the 31st after a shorter month', async () => {
    expect(await next('2026-02-28T07:00:00Z', made('2026-01-31'))).toBe('2026-03-31T06:00:00.000Z')
    expect(await next('2026-04-30T06:00:00Z', made('2026-01-31'))).toBe('2026-05-31T06:00:00.000Z')
    expect(await next('2026-02-28T07:00:00Z', made('2026-01-29'))).toBe('2026-03-29T06:00:00.000Z')
    expect(await next('2026-01-31T07:00:00Z', made('2025-12-31'))).toBe('2026-02-28T07:00:00.000Z')
    expect(await next('2027-02-28T07:00:00Z', { ...made('2024-02-29'), frequency: 'yearly' })).toBe(
      '2028-02-29T07:00:00.000Z'
    )
  })

  it('reads the day it was made on the workshop clock', async () => {
    // 23:30 UTC on the 30th is already the 31st in Oslo.
    const createdAt = new Date('2026-01-30T23:30:00Z')
    expect(await next('2026-02-28T07:00:00Z', { createdAt })).toBe('2026-03-31T06:00:00.000Z')
  })

  it('keeps the day of a schedule that was not cut short', async () => {
    // Made on the 31st, resumed on the 15th: it runs on the 15th since.
    expect(await next('2026-04-15T06:00:00Z', made('2026-01-31'))).toBe('2026-05-15T06:00:00.000Z')
    // Made on the 28th: it stays there.
    expect(await next('2026-02-28T07:00:00Z', made('2026-01-28'))).toBe('2026-03-28T07:00:00.000Z')
    expect(await next('2026-02-28T07:00:00Z', { ...made('2026-01-31'), frequency: 'weekly' })).toBe(
      '2026-03-07T07:00:00.000Z'
    )
  })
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
