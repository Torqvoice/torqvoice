'use server'

import { convertedWorkOrderId, withoutWorkOrder } from '@/features/customers/Lib/convertedWorkOrder'
import { deleteCustomFieldValuesOf } from '@/features/custom-fields/Lib/deleteCustomFieldValues'
import { resolveDocumentLocale, resolveWorkshopLocale } from '@/i18n/locale-from-request'
import { getTranslations } from 'next-intl/server'
import { z } from 'zod'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { createDraftRecord } from '@/features/vehicles/Lib/createDraftRecord'
import { lockJobTeam } from '@/features/workboard/Lib/jobTeam'
import { logAudit } from '@/lib/audit'
import { db, type TxClient } from '@/lib/db'
import { formatDateTime } from '@/lib/format'
import { notify } from '@/lib/notify'
import { serviceRecordHref } from '@/lib/service-record'
import { zonedDayKey } from '@/lib/timezone'
import { type BookableDay, availabilityFor, claimableResource } from '../Lib/booking'
import { type InspectionReminderSettings, loadInspectionReminderSettings } from '../Lib/settings'
import { untouchedBookingWhere } from '../Lib/untouchedBooking'
import { isRestoring } from '@/lib/backup/freeze'
import { vehicleName } from '@/lib/vehicle-name'

/**
 * The public side of a reminder link. No sign-in: the token was sent to the
 * customer's own phone or address, which is the same standing a one-time
 * code has, and it can only act on the one vehicle it was minted for.
 */

/** Per token, per minute. A person taps a few times; a script does not get to try more. */
const LIMIT_PER_MINUTE = 30
const budgets = new Map<string, { count: number; resetAt: number }>()
function overBudget(token: string): boolean {
  const now = Date.now()
  const entry = budgets.get(token)
  if (!entry || entry.resetAt <= now) {
    budgets.set(token, { count: 1, resetAt: now + 60_000 })
    return false
  }
  entry.count += 1
  return entry.count > LIMIT_PER_MINUTE
}

const tokenSchema = z
  .string()
  .min(16)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/)

export type BookingState = 'open' | 'booked' | 'past' | 'expired' | 'unavailable'

/**
 * Why a tap changed nothing. A code for the page to word, not an Error: Next.js
 * hides what an action throws from a production build, so a customer whose time
 * was taken read "An error occurred in the Server Components render".
 */
export type BookingRefusal =
  /** Somebody else has that time now. */
  | 'taken'
  /** The link cannot book or cancel as it stands; the page read again says why. */
  | 'closed'
  /** Too many taps, or the workshop is being restored: later. */
  | 'later'

export type BookingResult = { ok: true } | { ok: false; reason: BookingRefusal }

export interface BookingPage {
  state: BookingState
  workshop: { name: string; logoUrl: string | null; phone: string | null; address: string | null }
  vehicle: { label: string; licensePlate: string | null }
  dueAt: string
  expiresAt: string
  bookingMode: 'direct' | 'request'
  durationMinutes: number
  /** The workshop's zone; every time on the page is shown in it. */
  timeZone: string
  /** The workshop's date format, for the due date. */
  dateFormat?: string
  booking: {
    start: string
    end: string
    pendingApproval: boolean
    /** False once the workshop has started on the job: that takes a phone call. */
    canCancel: boolean
  } | null
  /** There was a booking and there is none now, whoever took it away. */
  lostBooking: boolean
  /** Whether the link books a new time once this one is cancelled. */
  canRebook: boolean
  days: BookableDay[]
  firstStart: string | null
}

async function loadSend(token: string, client: Pick<TxClient, 'inspectionReminderSend'> = db) {
  const send = await client.inspectionReminderSend.findUnique({
    where: { token },
    select: {
      id: true,
      organizationId: true,
      customerId: true,
      vehicleId: true,
      dueAt: true,
      expiresAt: true,
      bookedAt: true,
      cancelledAt: true,
      bookedServiceRecordId: true,
      bookedServiceRequestId: true,
      channel: true,
      recipient: true,
      campaign: { select: { createdById: true } },
      vehicle: {
        select: {
          year: true,
          make: true,
          model: true,
          licensePlate: true,
          isArchived: true,
          customerId: true,
          soldReportedAt: true,
        },
      },
      customer: { select: { name: true, taxExempt: true } },
    },
  })
  return send
}

type Send = NonNullable<Awaited<ReturnType<typeof loadSend>>>

/** The statuses of a job nobody has begun, whose time can be given back. */
const NOT_STARTED = ['pending', 'scheduled', 'waiting-parts']

/** What the link has booked, and what holds it: a job, or a request nobody has answered. */
interface CurrentBooking {
  start: Date
  end: Date
  pendingApproval: boolean
  job: {
    id: string
    vehicleId: string | null
    invoiceNumber: string | null
    /** Somebody at the workshop has started on it, or finished it. */
    started: boolean
  } | null
  /** Set when the job was made from the customer's request. */
  request: { id: string; description: string; adminNotes: string | null } | null
}

async function currentBooking(
  send: Send,
  client: Pick<TxClient, 'serviceRecord' | 'serviceRequest'> = db
): Promise<CurrentBooking | null> {
  const jobBooking = async (id: string, request: CurrentBooking['request']) => {
    const r = await client.serviceRecord.findUnique({
      where: { id, organizationId: send.organizationId },
      select: {
        id: true,
        vehicleId: true,
        invoiceNumber: true,
        startDateTime: true,
        endDateTime: true,
        status: true,
      },
    })
    if (!r?.startDateTime || !r.endDateTime || r.status === 'cancelled') return null
    return {
      start: r.startDateTime,
      end: r.endDateTime,
      pendingApproval: false,
      job: {
        id: r.id,
        vehicleId: r.vehicleId,
        invoiceNumber: r.invoiceNumber,
        started: !NOT_STARTED.includes(r.status),
      },
      request,
    }
  }

  if (send.bookedServiceRecordId) {
    const booking = await jobBooking(send.bookedServiceRecordId, null)
    if (booking) return booking
  }
  if (send.bookedServiceRequestId) {
    const r = await client.serviceRequest.findUnique({
      where: { id: send.bookedServiceRequestId },
      select: { id: true, description: true, adminNotes: true, preferredDate: true, status: true },
    })
    if (!r || r.status === 'cancelled' || r.status === 'dismissed') return null
    const converted = r.status === 'converted'
    // Approved: the job holds the time from here on, wherever the desk put it.
    const jobId = converted ? convertedWorkOrderId(r.adminNotes) : null
    if (jobId) return jobBooking(jobId, r)
    if (r.preferredDate) {
      return {
        start: r.preferredDate,
        end: new Date(r.preferredDate.getTime() + 60 * 60_000),
        pendingApproval: !converted,
        job: null,
        request: r,
      }
    }
  }
  return null
}

/** The last customer in line per workshop, in this process. */
const lines = new Map<string, Promise<unknown>>()

/**
 * Runs what books or cancels in one workshop one customer at a time. The
 * lookups before it are passed by two customers who tap the same time
 * together, or one who taps twice, so everything that decides a booking is
 * read inside.
 *
 * The lock holds across processes. Its key is its own: createDraftRecord may
 * take others, always after this one. The line in front of it is there because
 * waiting for the lock holds a database connection, and a busy workshop's
 * customers would take all ten. `work` reads through its transaction for the
 * same reason: one booking, one connection.
 */
async function inTurn<T>(organizationId: string, work: (tx: TxClient) => Promise<T>): Promise<T> {
  const ahead = lines.get(organizationId) ?? Promise.resolve()
  const mine = ahead.then(() =>
    db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('online_booking'), hashtext(${organizationId}))`
        return work(tx)
      },
      { timeout: 15_000 }
    )
  )
  const done = mine.catch(() => undefined)
  lines.set(organizationId, done)
  try {
    return await mine
  } finally {
    if (lines.get(organizationId) === done) lines.delete(organizationId)
  }
}

/** The vehicle is still this customer's to book in: not sold, moved to somebody else or put away. */
function stillTheirs(send: Send): boolean {
  const { vehicle } = send
  return !vehicle.isArchived && !vehicle.soldReportedAt && vehicle.customerId === send.customerId
}

function canBook(send: Send, now: Date): boolean {
  return stillTheirs(send) && now <= send.expiresAt
}

function stateOf(
  send: Send,
  booking: CurrentBooking | null,
  now: Date,
  timeZone: string
): BookingState {
  if (booking && booking.start.getTime() > now.getTime()) return 'booked'
  // On the day itself, and once the workshop has had the vehicle in, the page
  // says when the time was. It used to offer a new one, so a customer five
  // minutes late found no sign of the booking they had. A time that was missed
  // on an earlier day can be booked again.
  if (booking?.job) {
    const today = zonedDayKey(booking.start, timeZone) === zonedDayKey(now, timeZone)
    if (today || booking.job.started) return 'past'
  }
  return canBook(send, now) ? 'open' : 'expired'
}

async function workshopOf(organizationId: string, settings: InspectionReminderSettings) {
  const value = (key: string) =>
    db.appSetting
      .findUnique({
        where: { organizationId_key: { organizationId, key } },
        select: { value: true },
      })
      .then((row) => row?.value?.trim() || null)
  const [logo, address] = await Promise.all([
    value(SETTING_KEYS.COMPANY_LOGO),
    value(SETTING_KEYS.WORKSHOP_ADDRESS),
  ])
  return {
    name: settings.workshopName,
    logoUrl: logo ? `/api/public/logo/${organizationId}` : null,
    phone: settings.phone,
    address,
  }
}

export async function getBookingPage(rawToken: string): Promise<BookingPage | null> {
  const token = tokenSchema.safeParse(rawToken)
  if (!token.success) return null
  if (overBudget(token.data)) throw new Error('Too many requests, try again in a minute')
  const send = await loadSend(token.data)
  if (!send) return null
  const now = new Date()
  const settings = await loadInspectionReminderSettings(send.organizationId)
  const booking = await currentBooking(send)
  let state = stateOf(send, booking, now, settings.timeZone)
  const workshop = await workshopOf(send.organizationId, settings)
  const base = {
    workshop,
    vehicle: {
      label: `${vehicleName(send.vehicle)}`,
      // Whoever has the vehicle now may have changed the plate.
      licensePlate: send.vehicle.customerId === send.customerId ? send.vehicle.licensePlate : null,
    },
    dueAt: send.dueAt.toISOString(),
    expiresAt: send.expiresAt.toISOString(),
    bookingMode: settings.bookingMode,
    durationMinutes: settings.durationMinutes,
    timeZone: settings.timeZone,
    dateFormat: settings.dateFormat,
    booking: booking
      ? {
          start: booking.start.toISOString(),
          end: booking.end.toISOString(),
          pendingApproval: booking.pendingApproval,
          canCancel: !booking.job?.started,
        }
      : null,
    lostBooking: !booking && send.bookedAt !== null,
    canRebook: canBook(send, now),
  }
  if (state !== 'open') return { ...base, state, days: [], firstStart: null }
  const availability = await availabilityFor(send.organizationId, settings, now)
  if (availability.resources.length === 0) state = 'unavailable'
  return { ...base, state, days: availability.days, firstStart: availability.firstStart }
}

const confirmSchema = z.object({
  token: tokenSchema,
  start: z.string().datetime(),
  note: z.string().max(500).optional(),
})

/**
 * Book the chosen start. The slot is checked again here against everything
 * on the board, one customer at a time, so two customers tapping the same time
 * cannot both get it.
 */
export async function bookInspectionTime(raw: unknown): Promise<BookingResult> {
  const input = confirmSchema.parse(raw)
  if (overBudget(input.token)) return { ok: false, reason: 'later' }
  const send = await loadSend(input.token)
  if (!send) return { ok: false, reason: 'closed' }
  // No withAuth on the public link, so the restore freeze is checked here.
  if (isRestoring(send.organizationId)) return { ok: false, reason: 'later' }
  const now = new Date()

  const settings = await loadInspectionReminderSettings(send.organizationId)
  const start = new Date(input.start)
  const end = new Date(start.getTime() + settings.durationMinutes * 60_000)

  // Two readers, neither of them whoever is holding the phone: the workshop
  // reads the job and the notice, the customer gets the confirmation. Both are
  // in the workshop's language, as everything else it sends is.
  const [deskLocale, messageLocale] = await Promise.all([
    resolveWorkshopLocale(send.organizationId),
    resolveDocumentLocale(send.organizationId),
  ])
  const [desk, message] = await Promise.all([
    getTranslations({ locale: deskLocale, namespace: 'portal.booking' }),
    getTranslations({ locale: messageLocale, namespace: 'portal.booking' }),
  ])
  const vehicleLabel = `${vehicleName(send.vehicle)}`
  const title = desk('workOrderTitle', { vehicle: vehicleLabel })
  const note = input.note?.trim() || null

  const outcome = await inTurn(send.organizationId, async (tx) => {
    const latest = await loadSend(input.token, tx)
    const current = latest && (await currentBooking(latest, tx))
    if (!latest || stateOf(latest, current, now, settings.timeZone) !== 'open') {
      return 'closed' as const
    }
    const resource = await claimableResource(send.organizationId, settings, start, now, tx)
    if (!resource) return 'taken' as const

    const booked = { record: null as BookedJob | null, requestId: null as string | null }
    if (settings.bookingMode === 'direct') {
      // Numbered, taxed and given its shop fee and warranty as any other new
      // job is. Nobody at the workshop opened it, so it carries no one's name.
      const created = await createDraftRecord(
        { organizationId: send.organizationId, userId: null },
        {
          vehicleId: send.vehicleId,
          customerId: send.customerId,
          customerExempt: send.customer.taxExempt,
          title,
          startDateTime: start,
          endDateTime: end,
          // Null when whoever new jobs go to is taken then.
          technicianId: resource.technicianId ?? null,
          workBayId: resource.workBayId ?? undefined,
          tx,
        }
      )
      booked.record = await tx.serviceRecord.update({
        where: { id: created.id },
        data: {
          type: 'inspection',
          status: 'scheduled',
          description: note,
          bookingSource: 'online',
        },
        select: { id: true, vehicleId: true, invoiceNumber: true },
      })
    } else {
      const request = await tx.serviceRequest.create({
        data: {
          description: note ? `${title}\n${note}` : title,
          preferredDate: start,
          customerId: send.customerId,
          vehicleId: send.vehicleId,
          organizationId: send.organizationId,
        },
        select: { id: true },
      })
      booked.requestId = request.id
    }

    await tx.inspectionReminderSend.update({
      where: { id: send.id },
      data: {
        bookedAt: now,
        cancelledAt: null,
        bookedServiceRecordId: booked.record?.id ?? null,
        bookedServiceRequestId: booked.requestId,
      },
    })
    return booked
  })
  if (typeof outcome === 'string') return { ok: false, reason: outcome }
  const { record, requestId } = outcome

  if (record) {
    await auditJob(send.organizationId, record, 'service.create', 'service_bookAppointment')
  }

  // The server runs in UTC: the customer's confirmation and the desk's notice
  // both read the slot on the workshop's clock, as the cancellation already does.
  // Month names in the language each of the two is written in.
  const when = (locale: string) =>
    formatDateTime(start, settings.dateFormat, settings.timeFormat, settings.timeZone, locale)
  await notify({
    organizationId: send.organizationId,
    type: 'online_booking',
    title: desk('notificationTitle'),
    message: desk('notificationBody', {
      customer: send.customer.name,
      vehicle: withPlate(send.vehicle),
      when: when(deskLocale),
    }),
    entityType: record ? 'service_record' : 'service_request',
    entityId: record?.id ?? (requestId as string),
    entityUrl: record ? serviceRecordHref(record) : `/customers/${send.customerId}?tab=requests`,
  })

  // Confirmation on the channel the reminder came on, through the same queue.
  await db.scheduledMessage.create({
    data: {
      organizationId: send.organizationId,
      createdById: send.campaign.createdById,
      channel: send.channel,
      subject:
        send.channel === 'email'
          ? message('confirmationSubject', { workshop: settings.workshopName })
          : null,
      body: confirmationText(message, {
        pendingApproval: !record,
        workshop: settings.workshopName,
        vehicle: vehicleLabel,
        when: when(messageLocale),
        phone: settings.phone,
      }),
      recipient: send.recipient,
      customerId: send.customerId,
      vehicleId: send.vehicleId,
      sendAt: now,
      frequency: 'once',
      status: 'scheduled',
    },
  })

  return { ok: true }
}

/** "2019 Volvo V90 (EV11223)", for a workshop with more than one of them. */
function withPlate(vehicle: Send['vehicle']): string {
  const label = `${vehicleName(vehicle)}`
  return vehicle.licensePlate ? `${label} (${vehicle.licensePlate})` : label
}

/** What the customer is sent. A workshop with no phone number asks nobody to call it. */
function confirmationText(
  t: Awaited<ReturnType<typeof getTranslations<'portal.booking'>>>,
  input: {
    pendingApproval: boolean
    workshop: string
    vehicle: string
    when: string
    phone: string | null
  }
): string {
  const { pendingApproval, phone, ...values } = input
  if (!phone) {
    return pendingApproval
      ? t('confirmationBodyRequestNoPhone', values)
      : t('confirmationBodyNoPhone', values)
  }
  return pendingApproval
    ? t('confirmationBodyRequest', { ...values, phone })
    : t('confirmationBody', { ...values, phone })
}

/** A job the link booked, as the history and the notices need it. */
interface BookedJob {
  id: string
  vehicleId: string | null
  invoiceNumber: string | null
}

/**
 * Into the job's history, and from there to webhooks and connected calendars,
 * as the actions behind a sign-in are by withAuth. Under nobody's name: the
 * customer did it.
 */
async function auditJob(organizationId: string, job: BookedJob, action: string, key: string) {
  await logAudit(
    { userId: '', organizationId },
    {
      action,
      entity: 'ServiceRecord',
      entityId: job.id,
      details: { key, params: { ref: job.invoiceNumber || job.id } },
      metadata: { serviceRecordId: job.id, vehicleId: job.vehicleId, via: 'online-booking' },
    }
  )
}

/**
 * Takes the customer off a job they cancelled.
 *
 * A job nobody has put anything on goes with the booking. One somebody has is
 * kept with everything on it (its parts are out of stock, its deposit is
 * money taken) and only loses its time, so the slot can be booked again and
 * the job waits among the unscheduled ones for the office. One somebody has
 * started stays as it is.
 */
async function releaseJob(
  tx: TxClient,
  organizationId: string,
  { job, request }: { job: BookedJob; request: CurrentBooking['request'] }
): Promise<'deleted' | 'freed' | 'kept'> {
  // Hold the job still: a part or a payment being added right now lands
  // before the look below, or after the delete and is refused.
  await lockJobTeam(tx, { organizationId, serviceRecordId: job.id })
  // Kept by id beside the job, so the job itself cannot be asked about them.
  const filledIn = await tx.customFieldValue.count({
    where: {
      entityType: 'service_record',
      entityId: job.id,
      value: { not: '' },
      field: { organizationId },
    },
  })
  const deleted =
    filledIn > 0
      ? { count: 0 }
      : await tx.serviceRecord.deleteMany({
          where: {
            id: job.id,
            organizationId,
            ...(request
              ? { status: { in: ['pending', 'scheduled'] } }
              : { bookingSource: 'online', status: 'scheduled' }),
            ...untouchedBookingWhere(request?.description ?? null),
          },
        })
  if (deleted.count > 0) {
    await deleteCustomFieldValuesOf(tx, organizationId, 'service_record', [job.id])
    if (request) {
      await tx.serviceRequest.update({
        where: { id: request.id },
        data: { adminNotes: withoutWorkOrder(request.adminNotes) },
      })
    }
    return 'deleted'
  }
  const freed = await tx.serviceRecord.updateMany({
    where: {
      id: job.id,
      organizationId,
      status: { in: NOT_STARTED },
    },
    data: { startDateTime: null, endDateTime: null },
  })
  return freed.count > 0 ? 'freed' : 'kept'
}

/** Free the slot again. The link stays usable for a new time while it is open. */
export async function cancelInspectionBooking(rawToken: string): Promise<BookingResult> {
  const token = tokenSchema.parse(rawToken)
  if (overBudget(token)) return { ok: false, reason: 'later' }
  const send = await loadSend(token)
  if (!send) return { ok: false, reason: 'closed' }
  if (isRestoring(send.organizationId)) return { ok: false, reason: 'later' }
  const now = new Date()

  const cancelled = await inTurn(send.organizationId, async (tx) => {
    const latest = await loadSend(token, tx)
    const booking = latest && (await currentBooking(latest, tx))
    // Nothing ahead to cancel, or a job the workshop is already on: the
    // customer was told it was cancelled while the vehicle was being worked on.
    if (!booking || booking.start.getTime() <= now.getTime() || booking.job?.started) return null
    const { job, request } = booking
    const outcome = job ? await releaseJob(tx, send.organizationId, { job, request }) : 'kept'
    // A request made into a job stays converted, whatever became of the job.
    if (!job && request) {
      await tx.serviceRequest.updateMany({
        where: {
          id: request.id,
          organizationId: send.organizationId,
          status: { not: 'converted' },
        },
        data: { status: 'cancelled' },
      })
    }
    await tx.inspectionReminderSend.update({
      where: { id: send.id },
      data: { cancelledAt: now, bookedServiceRecordId: null, bookedServiceRequestId: null },
    })
    return { booking, outcome }
  })
  if (!cancelled) return { ok: false, reason: 'closed' }

  const { booking, outcome } = cancelled
  const { job, request } = booking
  if (job && outcome === 'deleted') {
    await auditJob(send.organizationId, job, 'service.delete', 'service_delete')
  } else if (job && outcome === 'freed') {
    await auditJob(send.organizationId, job, 'service.update', 'service_update')
  }

  const [shop, deskLocale] = await Promise.all([
    loadInspectionReminderSettings(send.organizationId),
    resolveWorkshopLocale(send.organizationId),
  ])
  const desk = await getTranslations({ locale: deskLocale, namespace: 'portal.booking' })
  await notify({
    organizationId: send.organizationId,
    type: 'online_booking_cancelled',
    title: desk('cancelledNotificationTitle'),
    message: desk('cancelledNotificationBody', {
      customer: send.customer.name,
      vehicle: withPlate(send.vehicle),
      when: formatDateTime(
        booking.start,
        shop.dateFormat,
        shop.timeFormat,
        shop.timeZone,
        deskLocale
      ),
    }),
    // Where to look: the job when it was kept, a cancelled request on the
    // customer, and the vehicle when the booked slot was deleted.
    ...(job && outcome !== 'deleted'
      ? { entityType: 'service_record', entityId: job.id, entityUrl: serviceRecordHref(job) }
      : request && !job
        ? {
            entityType: 'service_request',
            entityId: request.id,
            entityUrl: `/customers/${send.customerId}?tab=requests`,
          }
        : {
            entityType: 'vehicle',
            entityId: send.vehicleId,
            entityUrl: `/vehicles/${send.vehicleId}`,
          }),
  })
  return { ok: true }
}
