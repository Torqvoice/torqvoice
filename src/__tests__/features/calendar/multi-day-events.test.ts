/**
 * A booking that runs over several days, on each of those days: a car on the
 * lift from Monday to Thursday is in the way on Tuesday too, and an empty
 * Tuesday is an invitation to book the bay again.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next-intl/server', () => ({
  getTranslations: async () => {
    const t = (key: string) => key
    t.has = () => false
    return t
  },
}))
vi.mock('@/lib/workshop-timezone', () => ({
  workshopTimeZone: vi.fn(async () => 'Europe/Oslo'),
}))
vi.mock('@/features/workshop-calendar/Lib/loadCalendar.server', () => ({
  loadWorkshopCalendar: vi.fn(),
}))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
    serviceRecord: { findMany: vi.fn() },
    reminder: { findMany: vi.fn() },
    quote: { findMany: vi.fn() },
    scheduledMessage: { findMany: vi.fn() },
    externalCalendarEvent: { findMany: vi.fn() },
    appointment: { findMany: vi.fn() },
    technician: { findMany: vi.fn() },
  },
}))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { loadWorkshopCalendar } from '@/features/workshop-calendar/Lib/loadCalendar.server'
import { getCalendarEvents } from '@/features/calendar/Actions/calendarActions'
import { workshopTimeZone } from '@/lib/workshop-timezone'

const appointment = (startAt: string, endAt: string) => ({
  id: 'appt-1',
  title: 'Engine rebuild',
  description: null,
  startAt: new Date(startAt),
  endAt: new Date(endAt),
  vehicleId: null,
  customer: null,
  vehicle: null,
  _count: { notifications: 0 },
})
const job = (startDateTime: string, endDateTime: string) => ({
  id: 'job-1',
  title: 'Gearbox out',
  serviceDate: new Date(startDateTime),
  startDateTime: new Date(startDateTime),
  endDateTime: new Date(endDateTime),
  status: 'scheduled',
  invoiceNumber: null,
  totalAmount: 0,
  cost: 0,
  vehicleId: null,
  customer: null,
  vehicle: null,
  description: null,
  concerns: [],
  _count: { appointmentNotifications: 0 },
})

interface Moments {
  gte?: Date
  gt?: Date
  lt?: Date
}
const matches = (value: Date, m: Moments) =>
  (!m.gte || value >= m.gte) && (!m.gt || value > m.gt) && (!m.lt || value < m.lt)
/** Answers the way the database would: only rows the question asks for. */
function answering(rows: Record<string, unknown>[]) {
  return (async (args: { where: Record<string, unknown> }) => {
    const either = (args.where.OR ?? [args.where]) as Record<string, unknown>[]
    return rows.filter((row) =>
      either.some((cond) =>
        Object.entries(cond).every(([key, want]) =>
          key === 'organizationId'
            ? true
            : want === null
              ? row[key] === null
              : matches(row[key] as Date, want as Moments)
        )
      )
    )
  }) as never
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(workshopTimeZone).mockResolvedValue('Asia/Dubai')
  vi.mocked(getCachedSession).mockResolvedValue({
    user: { id: 'user-a', email: 'a@x.com' },
  } as never)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: 'org-a',
    role: 'owner',
    roleId: null,
    customRole: null,
  } as never)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
  vi.mocked(loadWorkshopCalendar).mockResolvedValue({
    calendar: { closures: [], absences: [] },
  } as never)
  for (const table of [
    db.serviceRecord,
    db.reminder,
    db.quote,
    db.scheduledMessage,
    db.externalCalendarEvent,
    db.appointment,
    db.technician,
  ]) {
    vi.mocked(table.findMany).mockResolvedValue([] as never)
  }
})

async function days(start: string, end: string) {
  const res = await getCalendarEvents({ start, end })
  expect(res.success).toBe(true)
  return (res.data ?? []).map(
    (e) => `${e.date} ${e.time ?? 'all day'}${e.endTime ? `-${e.endTime}` : ''}`
  )
}

describe('a booking over several days', () => {
  it('is on every day it covers, on the workshop clock', async () => {
    // Monday 09:00 to Thursday 16:00 in Dubai (UTC+4).
    vi.mocked(db.appointment.findMany).mockImplementation(
      answering([appointment('2027-01-04T05:00:00Z', '2027-01-07T12:00:00Z')])
    )
    expect(await days('2027-01-03', '2027-01-09')).toEqual([
      '2027-01-04 09:00-23:59',
      '2027-01-05 all day',
      '2027-01-06 all day',
      '2027-01-07 00:00-16:00',
    ])
  })

  it('is still there when the days shown begin after it started', async () => {
    vi.mocked(db.appointment.findMany).mockImplementation(
      answering([appointment('2027-01-04T05:00:00Z', '2027-01-07T12:00:00Z')])
    )
    vi.mocked(db.serviceRecord.findMany).mockImplementation(
      answering([job('2027-01-04T05:00:00Z', '2027-01-07T12:00:00Z')])
    )
    const both = ['2027-01-06 all day', '2027-01-07 00:00-16:00']
    expect(await days('2027-01-06', '2027-01-08')).toEqual([...both, ...both])
    // And gone the day after it ends.
    expect(await days('2027-01-08', '2027-01-09')).toEqual([])
  })

  it('stops the day before when it ends at midnight', async () => {
    vi.mocked(db.serviceRecord.findMany).mockImplementation(
      answering([job('2027-01-04T05:00:00Z', '2027-01-05T20:00:00Z')])
    )
    expect(await days('2027-01-03', '2027-01-09')).toEqual([
      '2027-01-04 09:00-23:59',
      '2027-01-05 all day',
    ])
  })

  it('leaves a booking within one day as it was, also on a day the clocks change', async () => {
    vi.mocked(workshopTimeZone).mockResolvedValue('America/New_York')
    vi.mocked(db.appointment.findMany).mockImplementation(
      answering([appointment('2027-03-14T05:30:00Z', '2027-03-14T14:00:00Z')])
    )
    expect(await days('2027-03-13', '2027-03-16')).toEqual(['2027-03-14 00:30-10:00'])
  })
})

describe('busy time from a connected calendar', () => {
  it('is still shown more than a month after it began', async () => {
    vi.mocked(db.externalCalendarEvent.findMany).mockResolvedValue([
      {
        id: 'ext-1',
        title: 'Lift 2 rented out',
        startAt: new Date('2026-11-19T20:00:00Z'),
        endAt: new Date('2027-01-20T20:00:00Z'),
        allDay: true,
        remoteUrl: null,
        connection: { connectorId: 'google-calendar' },
      },
    ] as never)
    expect(await days('2027-01-19', '2027-01-23')).toEqual([
      '2027-01-19 all day',
      '2027-01-20 all day',
    ])
  })
})
