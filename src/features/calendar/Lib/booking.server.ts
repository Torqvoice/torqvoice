import { getTranslations } from 'next-intl/server'
import { db } from '@/lib/db'
import { sanitizeHtml } from '@/lib/sanitize-html'
import { createLogger } from '@/lib/logger'
import { zonedDate } from '@/lib/timezone'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { loadBookingContext } from '@/features/workboard/Lib/bookings'
import {
  type Resource,
  bookingResources,
  freeResources,
} from '@/features/inspection-reminders/Lib/booking'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import {
  closuresDuring,
  dayOf,
  hoursOn,
  isOpenFor,
  startOfDay,
  addDays,
} from '@/features/workshop-calendar/Lib/calendar'
import { loadWorkshopCalendar } from '@/features/workshop-calendar/Lib/loadCalendar.server'
import {
  DEFAULT_TECHNICIAN_SETTING_KEYS,
  resolveDefaultTechnician,
} from '@/features/vehicles/Lib/defaultTechnician'
import type { BookingNotification } from '../Schema/bookingSchema'
import { appointmentConcerns, descriptionLines, withoutRepeats } from './appointment'

/*
 * The parts of booking from the calendar that more than one action needs. A
 * plain module rather than part of an action: a 'use server' file exposes
 * every export as an endpoint, and these take an organization id, which must
 * never be something a caller can choose.
 */

const log = createLogger('booking')

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0]

/** A day and a time on the workshop's clock, as the instant it is. */
export function wallClock(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return zonedDate(year, month, day, hour, minute, timeZone)
}

/**
 * What a booked job occupies, by the rule online booking counts with: a bay
 * when the shop has any, else a technician (`bookingResources`).
 *
 * A job being moved keeps what it holds when that is still free at the new
 * time, and is left out of the clash check so it does not collide with
 * itself. Otherwise the first one free for the whole stretch, preferring the
 * workshop's default technician among technicians, so the job lands where a
 * new job would. `full` when the shop has something to hold and all of it is
 * taken then; the booking stands without one and the office is told.
 *
 * `away` is who is on leave during any of it, for the technician a job in a
 * shop with bays has beside its bay.
 */
export async function resourceFor(
  organizationId: string,
  start: Date,
  durationMinutes: number,
  opts: { jobId?: string; current?: Resource } = {}
): Promise<{ resource: Resource | null; full: boolean; away: string[] }> {
  const resources = await bookingResources(organizationId)
  if (resources.length === 0) return { resource: null, full: false, away: [] }
  // From the day before the start to the day after the end, as loadBookingContext reads.
  const { bookings } = await loadBookingContext(organizationId, start, {
    days: Math.ceil(durationMinutes / (24 * 60)) + 1,
  })
  const others = opts.jobId ? bookings.filter((b) => b.id !== opts.jobId) : bookings
  const end = new Date(start.getTime() + durationMinutes * 60_000)
  const away = others.flatMap((b) =>
    b.kind === 'absence' && b.technicianId && b.start < end && b.end > start ? [b.technicianId] : []
  )
  const free = freeResources(start, durationMinutes, resources, others)
  if (free.length === 0) return { resource: null, full: true, away }
  const current = opts.current
  if (current?.workBayId || current?.technicianId) {
    const still = free.find(
      (r) =>
        (current.workBayId && r.workBayId === current.workBayId) ||
        (current.technicianId && r.technicianId === current.technicianId)
    )
    if (still) return { resource: still, full: false, away }
  }
  if (free[0].technicianId) {
    const preferred = await db.appSetting.findUnique({
      where: { organizationId_key: { organizationId, key: 'workshop.defaultTechnicianId' } },
      select: { value: true },
    })
    const theirs = free.find((r) => r.technicianId === preferred?.value)
    if (theirs) return { resource: theirs, full: false, away }
  }
  return { resource: free[0], full: false, away }
}

/**
 * The workshop's default technician, when they are among those away: the job
 * would go to them without anybody having chosen it. Null when they are in,
 * or there is none.
 */
export async function defaultTechnicianAway(
  organizationId: string,
  away: string[]
): Promise<{ id: string; name: string } | null> {
  if (away.length === 0) return null
  const settings = await db.appSetting.findMany({
    where: { organizationId, key: { in: [...DEFAULT_TECHNICIAN_SETTING_KEYS] } },
    select: { key: true, value: true },
  })
  const technician = await resolveDefaultTechnician(
    organizationId,
    Object.fromEntries(settings.map((s) => [s.key, s.value]))
  )
  return technician && away.includes(technician.id) ? technician : null
}

/**
 * The car and the customer a booking names, looked up in this workshop:
 * ids from the browser can belong to another one. A car brings its owner;
 * a customer is only looked up for a booking without a car.
 */
export async function bookingParties(
  organizationId: string,
  ids: { vehicleId?: string; customerId?: string }
) {
  const vehicle = ids.vehicleId
    ? await db.vehicle.findFirst({
        where: { id: ids.vehicleId, organizationId },
        select: { id: true, customerId: true, customer: { select: { taxExempt: true } } },
      })
    : null
  if (ids.vehicleId && !vehicle) throw new Error('Vehicle not found')
  const customer =
    !vehicle && ids.customerId
      ? await db.customer.findFirst({
          where: { id: ids.customerId, organizationId },
          select: { id: true, taxExempt: true },
        })
      : null
  if (!vehicle && ids.customerId && !customer) throw new Error('Customer not found')
  return { vehicle, customer }
}

/**
 * Refuses a message to a customer it cannot reach: with no number or address
 * on file it would fail when its time comes, after the workshop has counted
 * on it.
 */
export async function assertCustomerReachable(
  organizationId: string,
  customerId: string | null | undefined,
  notifications: Pick<BookingNotification, 'channel'>[]
) {
  const sms = notifications.some((n) => n.channel === 'customer_sms')
  const email = notifications.some((n) => n.channel === 'customer_email')
  if (!sms && !email) return
  const t = await getTranslations('calendar.appointment')
  const customer = customerId
    ? await db.customer.findFirst({
        where: { id: customerId, organizationId },
        select: { name: true, phone: true, email: true },
      })
    : null
  // A car on file without an owner: there is nobody to send it to.
  if (!customer) throw new Error(t('missing.customerNotice'))
  if (sms && !customer.phone?.trim()) {
    throw new Error(t('customerNoPhone', { name: customer.name }))
  }
  if (email && !customer.email?.trim()) {
    throw new Error(t('customerNoEmail', { name: customer.name }))
  }
}

/** Why the workshop is closed when a booking starts; the name of the closure, when it has one. */
export interface ClosedThen {
  name: string | null
}

/**
 * Whether the workshop is closed for a booking, to say so once it is made: a
 * wrong week or a morning meant as an evening is noticed then, and not when
 * the customer stands at the door. Booking then is allowed all the same.
 *
 * Judged on the day it starts, because a car can stay overnight. Outside the
 * day's hours only counts against hours the workshop has set itself. Null
 * when it is open, and when that cannot be read: the booking is made by now.
 */
export async function closedThen(
  organizationId: string,
  start: Date,
  end: Date
): Promise<ClosedThen | null> {
  try {
    const timeZone = await workshopTimeZone(organizationId)
    const key = dayOf(start, timeZone)
    const { enabled, calendar } = await loadWorkshopCalendar(organizationId, { from: key, to: key })
    if (!enabled) return null
    const midnight = startOfDay(addDays(key, 1), timeZone)
    const sameDay = end < midnight ? end : midnight
    const closures = closuresDuring(calendar, start, sameDay)
    if (closures.length > 0) return { name: closures.map((c) => c.name).join(', ') }
    if (!hoursOn(calendar, key)) return { name: null }
    // Its first minutes, not all of it: a job may well run past closing time.
    if (isOpenFor(calendar, start, new Date(start.getTime() + 60_000))) return null
    const own = await db.appSetting.findFirst({
      where: {
        organizationId,
        key: {
          in: [
            SETTING_KEYS.OPENING_HOURS,
            SETTING_KEYS.WORKBOARD_WORK_DAY_START,
            SETTING_KEYS.WORKBOARD_WORK_DAY_END,
          ],
        },
      },
      select: { id: true },
    })
    return own ? { name: null } : null
  } catch (error) {
    log.error('Could not read whether the workshop is open', { organizationId, err: error })
    return null
  }
}

/** The description as it is kept: cleaned, and nothing at all when it says nothing. */
export function cleanDescription(html: string | undefined): string | null {
  if (!html) return null
  const clean = sanitizeHtml(html).trim()
  const text = clean
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim()
  return text ? clean : null
}

/**
 * A booked job's conditions: the work lines, then what the description says
 * that they do not, as plain lines. The title only when neither says anything.
 * A job keeps no description of its own, so the conditions are the one copy.
 */
export function bookingConcerns(
  work: string | undefined,
  description: string | null | undefined,
  title: string
): string[] {
  const lines = withoutRepeats(appointmentConcerns(work ?? ''), descriptionLines(description))
  return lines.length > 0 ? lines : [title.trim()]
}

const sameTiming = (
  a: { channel: string; amount: number; unit: string; atTime: string | null },
  b: { channel: string; amount: number; unit: string; atTime: string | null }
) => a.channel === b.channel && a.amount === b.amount && a.unit === b.unit && a.atTime === b.atTime

/**
 * Makes a booking's notifications the ones asked for. One that is still
 * wanted is left exactly as it was, keeping who set it (the email is theirs)
 * and whether it has already gone out; the rest go, and new ones are set by
 * the person saving.
 */
export async function syncNotifications(
  tx: Tx,
  owner: { organizationId: string; userId: string } & (
    | { appointmentId: string; serviceRecordId?: never }
    | { serviceRecordId: string; appointmentId?: never }
  ),
  wanted: BookingNotification[]
) {
  const target = owner.appointmentId
    ? { appointmentId: owner.appointmentId }
    : { serviceRecordId: owner.serviceRecordId as string }
  const existing = await tx.appointmentNotification.findMany({
    where: { organizationId: owner.organizationId, ...target },
    select: { id: true, channel: true, amount: true, unit: true, atTime: true },
  })
  const kept = new Set<string>()
  const toCreate: BookingNotification[] = []
  for (const n of wanted) {
    const match = existing.find((e) => !kept.has(e.id) && sameTiming(e, n))
    if (match) kept.add(match.id)
    else toCreate.push(n)
  }
  const gone = existing.filter((e) => !kept.has(e.id)).map((e) => e.id)
  if (gone.length > 0) {
    await tx.appointmentNotification.deleteMany({
      where: { id: { in: gone }, organizationId: owner.organizationId },
    })
  }
  if (toCreate.length > 0) {
    await tx.appointmentNotification.createMany({
      data: toCreate.map((n) => ({
        organizationId: owner.organizationId,
        userId: owner.userId,
        ...target,
        channel: n.channel,
        amount: n.amount,
        unit: n.unit,
        atTime: n.atTime,
      })),
    })
  }
}
