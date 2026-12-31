import { type BoardReader, loadBookingContext } from '@/features/workboard/Lib/bookings'
import { type Booking, type Slot, findConflicts } from '@/features/workboard/Lib/availability'
import {
  DEFAULT_TECHNICIAN_SETTING_KEYS,
  resolveDefaultTechnician,
} from '@/features/vehicles/Lib/defaultTechnician'
import { db, type TxClient } from '@/lib/db'
import {
  addZonedDays,
  atZonedTime,
  isZonedWeekend,
  startOfZonedDay,
  zonedDayKey,
} from '@/lib/timezone'
import type { InspectionReminderSettings } from './settings'
import {
  type Interval,
  type WorkshopCalendar,
  dayState,
  openIntervalsOn,
} from '@/features/workshop-calendar/Lib/calendar'

/**
 * What a customer may book from a reminder link: whole slots of the
 * workshop's inspection duration, on working days from the lead time out to
 * the horizon, wherever a bay (or, in a shop without bays, a technician) is
 * free. Times are the workshop's own wall clock, the same reckoning the
 * work board uses.
 */

export interface Resource {
  technicianId?: string | null
  workBayId?: string | null
}

export type DayStatus = 'open' | 'limited' | 'full' | 'closed'

export interface BookableDay {
  /** YYYY-MM-DD in the workshop's day. */
  date: string
  status: DayStatus
  /** ISO start times that are free. Empty when full or closed. */
  starts: string[]
  /** Why a closed day is closed, when a holiday or closure says ("Christmas Day"). */
  closedFor?: string | null
}

const STEP_MINUTES = 30
const DAY_MS = 24 * 60 * 60_000

export function dayKey(d: Date, timeZone: string): string {
  return zonedDayKey(d, timeZone)
}

/** Bays when the shop has any, else technicians: what a booking occupies. */
export async function bookingResources(
  organizationId: string,
  client: Pick<TxClient, 'workBay' | 'technician'> = db
): Promise<Resource[]> {
  const bays = await client.workBay.findMany({
    where: { organizationId, isActive: true },
    select: { id: true },
    orderBy: { name: 'asc' },
  })
  if (bays.length > 0) return bays.map((b) => ({ workBayId: b.id }))
  const techs = await client.technician.findMany({
    where: { organizationId, isActive: true },
    select: { id: true },
    orderBy: { name: 'asc' },
  })
  return techs.map((t) => ({ technicianId: t.id }))
}

/** Resources with nothing in the way of this slot. */
export function freeResources(
  start: Date,
  durationMinutes: number,
  resources: Resource[],
  bookings: Booking[]
): Resource[] {
  const end = new Date(start.getTime() + durationMinutes * 60_000)
  return resources.filter((r) => {
    const slot: Slot = { start, end, technicianId: r.technicianId, workBayId: r.workBayId }
    return findConflicts(slot, bookings).length === 0
  })
}

/** What a time a customer asked for is read through. */
type HeldReader = Pick<TxClient, 'inspectionReminderSend' | 'serviceRequest'>

/**
 * The times customers have asked for with a booking link and the workshop has
 * not answered yet. Such a time is held for them, or two customers could ask
 * for the same one and the workshop would have to turn one of them away.
 * Accepting makes a job, which holds the time from then on; dismissing or
 * cancelling the request gives it back.
 *
 * Only requests from a link: one written in the portal names a day the
 * customer would like, not a time that was offered to them.
 */
async function heldStarts(
  organizationId: string,
  from: Date,
  to: Date,
  client: HeldReader
): Promise<{ id: string; start: Date }[]> {
  const waiting = await client.serviceRequest.findMany({
    where: { organizationId, status: 'pending', preferredDate: { gte: from, lt: to } },
    select: { id: true, preferredDate: true },
    orderBy: { preferredDate: 'asc' },
  })
  if (waiting.length === 0) return []
  const sends = await client.inspectionReminderSend.findMany({
    where: { organizationId, bookedServiceRequestId: { in: waiting.map((r) => r.id) } },
    select: { bookedServiceRequestId: true },
  })
  const fromLink = new Set(sends.map((s) => s.bookedServiceRequestId))
  return waiting.flatMap((r) =>
    r.preferredDate && fromLink.has(r.id) ? [{ id: r.id, start: r.preferredDate }] : []
  )
}

/**
 * The bookings with every held time put on a bay (or technician) that is free
 * then, the way accepting the request would. A held time that fits nowhere any
 * more, because the workshop filled the day itself, takes nothing.
 */
export function withHeldTimes(
  held: { id: string; start: Date }[],
  durationMinutes: number,
  resources: Resource[],
  bookings: Booking[]
): Booking[] {
  const all = [...bookings]
  for (const { id, start } of held) {
    const [resource] = freeResources(start, durationMinutes, resources, all)
    if (!resource) continue
    all.push({
      id,
      kind: 'serviceRecord',
      label: '',
      start,
      end: new Date(start.getTime() + durationMinutes * 60_000),
      ...resource,
    })
  }
  return all
}

/** The first day a customer may book: lead days from today, at the shop's midnight. */
export function firstBookableDay(now: Date, leadDays: number, timeZone: string): Date {
  return addZonedDays(startOfZonedDay(now, timeZone), Math.max(1, leadDays), timeZone)
}

/**
 * When the shop takes bookings on `day`: its open stretches from the calendar
 * (hours per weekday, less closures), or the one usual day on weekdays when
 * there is no calendar.
 */
function bookingStretches(
  day: Date,
  settings: InspectionReminderSettings,
  calendar: WorkshopCalendar | undefined
): Interval[] {
  const zone = settings.timeZone
  if (calendar) return openIntervalsOn(calendar, dayKey(day, zone))
  if (!settings.workingHours.includeWeekends && isZonedWeekend(day, zone)) return []
  return [
    {
      start: atZonedTime(day, settings.workingHours.start, zone),
      end: atZonedTime(day, settings.workingHours.end, zone),
    },
  ]
}

/** The grid of start times in a stretch: every STEP_MINUTES from its start. */
function startsIn(stretch: Interval, durationMinutes: number): Date[] {
  const out: Date[] = []
  for (
    let cursor = stretch.start;
    cursor.getTime() + durationMinutes * 60_000 <= stretch.end.getTime();
    cursor = new Date(cursor.getTime() + STEP_MINUTES * 60_000)
  ) {
    out.push(cursor)
  }
  return out
}

/**
 * Every day in the booking window with its free start times. A start is
 * free when more resources are free than the walk-in reserve keeps back.
 * Closed days, holidays and closed hours come from the calendar when given.
 */
export function bookableDays(input: {
  now: Date
  settings: InspectionReminderSettings
  resources: Resource[]
  bookings: Booking[]
  calendar?: WorkshopCalendar
}): BookableDay[] {
  const { settings, resources, bookings, calendar } = input
  const zone = settings.timeZone
  const days: BookableDay[] = []
  const first = firstBookableDay(input.now, settings.leadDays, zone)
  const totalDays = settings.horizonWeeks * 7
  for (let i = 0; i < totalDays; i++) {
    const day = addZonedDays(first, i, zone)
    const stretches = bookingStretches(day, settings, calendar)
    if (stretches.length === 0) {
      const closedFor = calendar
        ? (dayState(calendar, dayKey(day, zone)).closures[0]?.name ?? null)
        : null
      days.push({ date: dayKey(day, zone), status: 'closed', starts: [], closedFor })
      continue
    }
    const starts: string[] = []
    let possible = 0
    for (const stretch of stretches) {
      for (const cursor of startsIn(stretch, settings.durationMinutes)) {
        possible += 1
        const free = freeResources(cursor, settings.durationMinutes, resources, bookings)
        if (free.length > settings.walkInReserve) starts.push(cursor.toISOString())
      }
    }
    const status: DayStatus =
      starts.length === 0 ? 'full' : starts.length * 2 < possible ? 'limited' : 'open'
    days.push({ date: dayKey(day, zone), status, starts })
  }
  return days
}

/** Everything the booking page needs about availability, in one read. */
export async function availabilityFor(
  organizationId: string,
  settings: InspectionReminderSettings,
  now = new Date()
): Promise<{ resources: Resource[]; days: BookableDay[]; firstStart: string | null }> {
  const resources = await bookingResources(organizationId)
  if (resources.length === 0) return { resources, days: [], firstStart: null }
  // The whole window the page offers: lead days, the horizon, and a day spare.
  const window = settings.leadDays + settings.horizonWeeks * 7 + 1
  const [{ bookings: booked, hours }, held] = await Promise.all([
    loadBookingContext(organizationId, now, { days: window }),
    heldStarts(organizationId, now, new Date(now.getTime() + window * DAY_MS), db),
  ])
  const bookings = withHeldTimes(held, settings.durationMinutes, resources, booked)
  const days = bookableDays({ now, settings, resources, bookings, calendar: hours.calendar })
  const firstStart = days.find((d) => d.starts.length > 0)?.starts[0] ?? null
  return { resources, days, firstStart }
}

/**
 * Whether one start is bookable right now, and which resource takes it.
 * Read again at confirm time, so two customers cannot both get 08:00.
 *
 * In a shop with bays it is the bays that say how many cars it can take. The
 * technician new jobs go to comes along when they are free then. When they
 * are not, the job is left for the workshop to assign, rather than put on top
 * of what they already have.
 *
 * Reads through `client`, the transaction the booking is written in.
 */
export async function claimableResource(
  organizationId: string,
  settings: InspectionReminderSettings,
  start: Date,
  now = new Date(),
  client: BoardReader & HeldReader & Pick<TxClient, 'workBay' | 'technician'> = db
): Promise<Resource | null> {
  const zone = settings.timeZone
  const first = firstBookableDay(now, settings.leadDays, zone)
  if (start < first) return null
  const horizonEnd = addZonedDays(first, settings.horizonWeeks * 7, zone)
  if (start >= horizonEnd) return null

  const resources = await bookingResources(organizationId, client)
  if (resources.length === 0) return null
  // Read around the start itself, however far into the horizon it is.
  const { bookings: booked, hours } = await loadBookingContext(organizationId, start, {
    days: 2,
    client,
  })
  // The same stretches and grid the page offered, read again: a closure added
  // since the page opened takes the time away.
  const offered = bookingStretches(start, settings, hours.calendar).some((stretch) =>
    startsIn(stretch, settings.durationMinutes).some((s) => s.getTime() === start.getTime())
  )
  if (!offered) return null
  // A day around the start covers every held time that could overlap it.
  const held = await heldStarts(
    organizationId,
    new Date(start.getTime() - DAY_MS),
    new Date(start.getTime() + DAY_MS),
    client
  )
  const bookings = withHeldTimes(held, settings.durationMinutes, resources, booked)
  const free = freeResources(start, settings.durationMinutes, resources, bookings)
  if (free.length <= settings.walkInReserve) return null
  if (free[0].technicianId) return free[0]

  const rows = await client.appSetting.findMany({
    where: { organizationId, key: { in: [...DEFAULT_TECHNICIAN_SETTING_KEYS] } },
    select: { key: true, value: true },
  })
  const usual = await resolveDefaultTechnician(
    organizationId,
    Object.fromEntries(rows.map((r) => [r.key, r.value])),
    client
  )
  const theirs = usual ? [{ technicianId: usual.id }] : []
  const [technician] = freeResources(start, settings.durationMinutes, theirs, bookings)
  return { ...free[0], technicianId: technician?.technicianId ?? null }
}
