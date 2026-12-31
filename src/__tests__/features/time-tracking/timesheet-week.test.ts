/**
 * "This week" on the timesheet starts on the workshop's own first day of the
 * week, wherever the workshop is: in Auckland's summer (UTC+13) noon is still
 * the day before in UTC.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const zone = vi.hoisted(() => ({ current: 'Pacific/Auckland' }))
vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(), auditDetails: vi.fn() }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => zone.current }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    appSetting: { findFirst: vi.fn(), findMany: vi.fn() },
    technician: { findMany: vi.fn() },
    timeEntry: { findMany: vi.fn() },
  },
}))

import { presetRange } from '@/app/(authenticated)/timesheets/timesheets-client'
import { getTimesheet } from '@/features/time-tracking/Actions/timesheetActions'
import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'

/** [zone, now, week start day, first and last day of the week] */
const WEEKS: [string, string, number, string, string][] = [
  // Wednesday 14 January 2026, 10:00 in Auckland (UTC+13).
  ['Pacific/Auckland', '2026-01-13T21:00:00Z', 1, '2026-01-12', '2026-01-18'],
  ['Pacific/Auckland', '2026-01-13T21:00:00Z', 0, '2026-01-11', '2026-01-17'],
  // Monday morning there: the week that has just begun.
  ['Pacific/Auckland', '2026-01-11T20:00:00Z', 1, '2026-01-12', '2026-01-18'],
  // Winter (UTC+12) and zones on the other side.
  ['Pacific/Auckland', '2026-07-14T21:00:00Z', 1, '2026-07-13', '2026-07-19'],
  ['Pacific/Kiritimati', '2026-01-13T21:00:00Z', 1, '2026-01-12', '2026-01-18'],
  ['Pacific/Pago_Pago', '2026-01-13T21:00:00Z', 1, '2026-01-12', '2026-01-18'],
  ['Europe/Oslo', '2026-01-13T21:00:00Z', 1, '2026-01-12', '2026-01-18'],
]

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getCachedSession).mockResolvedValue({
    user: { id: 'user-1', email: 'user@example.com' },
  } as never)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  } as never)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
  vi.mocked(db.appSetting.findMany).mockResolvedValue([])
  vi.mocked(db.technician.findMany).mockResolvedValue([])
  vi.mocked(db.timeEntry.findMany).mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the timesheet week', () => {
  it.each(WEEKS)('in %s at %s, week starting on %i', async (timeZone, now, start, from, to) => {
    expect(presetRange('thisWeek', timeZone, start, new Date(now))).toEqual({ from, to })

    zone.current = timeZone
    vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] })
    vi.mocked(db.appSetting.findFirst).mockResolvedValue({ value: String(start) } as never)
    const result = await getTimesheet({})
    expect(result.error).toBeUndefined()
    expect(result.data).toMatchObject({ fromKey: from, toKey: to, askedToKey: to })
  })

  it('says when a long period was cut short', async () => {
    zone.current = 'Pacific/Auckland'
    const result = await getTimesheet({ from: '2026-07-01', to: '2026-12-31' })
    expect(result.data).toMatchObject({
      fromKey: '2026-07-01',
      toKey: '2026-09-30',
      askedToKey: '2026-12-31',
    })
  })
})
