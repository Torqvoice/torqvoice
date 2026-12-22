'use server'

import { convertedWorkOrderId, withoutWorkOrder } from '@/features/customers/Lib/convertedWorkOrder'
import { deleteCustomFieldValuesOf } from '@/features/custom-fields/Lib/deleteCustomFieldValues'
import { getLocale, getTranslations } from 'next-intl/server'
import { z } from 'zod'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { createDraftRecord } from '@/features/vehicles/Lib/createDraftRecord'
import { lockJobTeam } from '@/features/workboard/Lib/jobTeam'
import { logAudit } from '@/lib/audit'
import { db, type TxClient } from '@/lib/db'
import { formatDateTime } from '@/lib/format'
import { notify } from '@/lib/notify'
import { serviceRecordHref } from '@/lib/service-record'
import { type BookableDay, availabilityFor, claimableResource } from '../Lib/booking'
import { type InspectionReminderSettings, loadInspectionReminderSettings } from '../Lib/settings'
import { untouchedBookingWhere } from '../Lib/untouchedBooking'
import { assertNotRestoring } from '@/lib/backup/freeze'
import { vehicleName } from '@/lib/vehicle-name'

/**
 * The public side of a reminder link. No sign-in: the token was sent to the
 * customer's own phone or address, which is the same standing a one-time
 * code has, and it can only act on the one vehicle it was minted for.
 */

/** Per token, per minute. A person taps a few times; a script does not get to try more. */
const LIMIT_PER_MINUTE = 30
const budgets = new Map<string, { count: number; resetAt: number }>()
function guard(token: string): void {
  const now = Date.now()
  const entry = budgets.get(token)
  if (!entry || entry.resetAt <= now) {
    budgets.set(token, { count: 1, resetAt: now + 60_000 })
    return
  }
  entry.count += 1
  if (entry.count > LIMIT_PER_MINUTE) throw new Error('Too many requests, try again in a minute')
}

const tokenSchema = z
  .string()
  .min(16)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/)

export type BookingState = 'open' | 'booked' | 'expired' | 'cancelled' | 'unavailable'

export interface BookingPage {
  state: BookingState
  workshop: { name: string; logoUrl: string | null; phone: string | null }
  vehicle: { label: string; licensePlate: string | null }
  dueAt: string
  expiresAt: string
  bookingMode: 'direct' | 'request'
  durationMinutes: number
  /** The workshop's zone; every time on the page is shown in it. */
  timeZone: string
  /** The workshop's date format, for the due date. */
  dateFormat?: string
  booking: { start: string; end: string; pendingApproval: boolean } | null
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
        select: { year: true, make: true, model: true, licensePlate: true, isArchived: true },
      },
      customer: { select: { name: true, taxExempt: true } },
    },
  })
  return send
}

type Send = NonNullable<Awaited<ReturnType<typeof loadSend>>>

/** What the link has booked, and what holds it: a job, or a request nobody has answered. */
interface CurrentBooking {
  start: Date
  end: Date
  pendingApproval: boolean
  job: { id: string; vehicleId: string | null; invoiceNumber: string | null } | null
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
      job: { id: r.id, vehicleId: r.vehicleId, invoiceNumber: r.invoiceNumber },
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

function stateOf(send: Send, booking: CurrentBooking | null, now: Date): BookingState {
  if (booking && booking.start.getTime() > now.getTime()) return 'booked'
  if (send.cancelledAt && !booking) return now > send.expiresAt ? 'expired' : 'open'
  if (now > send.expiresAt) return 'expired'
  return 'open'
}

async function workshopOf(organizationId: string, settings: InspectionReminderSettings) {
  const logo = await db.appSetting.findUnique({
    where: { organizationId_key: { organizationId, key: SETTING_KEYS.COMPANY_LOGO } },
    select: { value: true },
  })
  return {
    name: settings.workshopName,
    logoUrl: logo?.value ? `/api/public/logo/${organizationId}` : null,
    phone: settings.phone,
  }
}

export async function getBookingPage(rawToken: string): Promise<BookingPage | null> {
  const token = tokenSchema.safeParse(rawToken)
  if (!token.success) return null
  guard(token.data)
  const send = await loadSend(token.data)
  if (!send || send.vehicle.isArchived) return null
  const now = new Date()
  const settings = await loadInspectionReminderSettings(send.organizationId)
  const booking = await currentBooking(send)
  let state = stateOf(send, booking, now)
  const workshop = await workshopOf(send.organizationId, settings)
  const base = {
    workshop,
    vehicle: {
      label: `${vehicleName(send.vehicle)}`,
      licensePlate: send.vehicle.licensePlate,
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
        }
      : null,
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
export async function confirmBooking(raw: unknown) {
  const input = confirmSchema.parse(raw)
  guard(input.token)
  const send = await loadSend(input.token)
  if (!send || send.vehicle.isArchived) throw new Error('This link is not valid')
  // No withAuth on the public link, so the restore freeze is checked here.
  assertNotRestoring(send.organizationId)
  const now = new Date()

  const settings = await loadInspectionReminderSettings(send.organizationId)
  const start = new Date(input.start)
  const end = new Date(start.getTime() + settings.durationMinutes * 60_000)

  const t = await getTranslations('portal.booking')
  const vehicleLabel = `${vehicleName(send.vehicle)}`
  const title = t('workOrderTitle', { vehicle: vehicleLabel })
  const note = input.note?.trim() || null

  const { record, requestId } = await inTurn(send.organizationId, async (tx) => {
    const latest = await loadSend(input.token, tx)
    if (!latest || stateOf(latest, await currentBooking(latest, tx), now) !== 'open') {
      throw new Error('This link can no longer book')
    }
    const resource = await claimableResource(send.organizationId, settings, start, now, tx)
    if (!resource) throw new Error('That time was just taken, please pick another')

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

  if (record) {
    await auditJob(send.organizationId, record, 'service.create', 'service_bookAppointment')
  }

  // The server runs in UTC: the customer's confirmation and the desk's notice
  // both read the slot on the workshop's clock, as the cancellation already does.
  // Month names in the language the confirmation itself is written in.
  const when = formatDateTime(
    start,
    settings.dateFormat,
    settings.timeFormat,
    settings.timeZone,
    await getLocale()
  )
  await notify({
    organizationId: send.organizationId,
    type: 'online_booking',
    title: t('notificationTitle'),
    message: t('notificationBody', {
      customer: send.customer.name,
      vehicle: send.vehicle.licensePlate
        ? `${vehicleLabel} (${send.vehicle.licensePlate})`
        : vehicleLabel,
      when,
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
          ? t('confirmationSubject', { workshop: settings.workshopName })
          : null,
      body: t(settings.bookingMode === 'direct' ? 'confirmationBody' : 'confirmationBodyRequest', {
        workshop: settings.workshopName,
        vehicle: vehicleLabel,
        when,
        phone: settings.phone ?? '',
      }),
      recipient: send.recipient,
      customerId: send.customerId,
      vehicleId: send.vehicleId,
      sendAt: now,
      frequency: 'once',
      status: 'scheduled',
    },
  })

  return { start: start.toISOString(), end: end.toISOString(), pendingApproval: !record }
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
      status: { in: ['pending', 'scheduled', 'waiting-parts'] },
    },
    data: { startDateTime: null, endDateTime: null },
  })
  return freed.count > 0 ? 'freed' : 'kept'
}

/** Free the slot again. The link stays usable for a new time while it is open. */
export async function cancelBooking(rawToken: string) {
  const token = tokenSchema.parse(rawToken)
  guard(token)
  const send = await loadSend(token)
  if (!send) throw new Error('This link is not valid')
  assertNotRestoring(send.organizationId)
  const now = new Date()
  const t = await getTranslations('portal.booking')
  const vehicleLabel = `${vehicleName(send.vehicle)}`

  const { booking, outcome } = await inTurn(send.organizationId, async (tx) => {
    const latest = await loadSend(token, tx)
    const booking = latest && (await currentBooking(latest, tx))
    if (!booking || booking.start.getTime() <= now.getTime()) {
      throw new Error('There is no upcoming booking to cancel')
    }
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

  const { job, request } = booking
  if (job && outcome === 'deleted') {
    await auditJob(send.organizationId, job, 'service.delete', 'service_delete')
  } else if (job && outcome === 'freed') {
    await auditJob(send.organizationId, job, 'service.update', 'service_update')
  }

  await notify({
    organizationId: send.organizationId,
    type: 'online_booking_cancelled',
    title: t('cancelledNotificationTitle'),
    message: t('cancelledNotificationBody', {
      customer: send.customer.name,
      vehicle: vehicleLabel,
      when: await (async () => {
        const shop = await loadInspectionReminderSettings(send.organizationId)
        return formatDateTime(
          booking.start,
          shop.dateFormat,
          shop.timeFormat,
          shop.timeZone,
          await getLocale()
        )
      })(),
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
