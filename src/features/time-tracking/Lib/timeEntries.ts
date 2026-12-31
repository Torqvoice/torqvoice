import { Prisma } from '@/generated/prisma/client'
import { logAudit } from '@/lib/audit'
import { db, type TxClient } from '@/lib/db'
import { notificationBus } from '@/lib/notification-bus'
import { announceJobStatusChanged } from '@/features/vehicles/Lib/jobEvents'
import { isCancelled, statusColumns } from '@/features/work-order-statuses/Lib/stages'
import { CANCELLED_JOB_REFUSAL } from '@/features/invoices/Lib/cancelInvoice'

/**
 * Clocking a technician on and off a job.
 *
 * Kept out of the route handlers because the web app needs exactly the same
 * rules the moment it grows start/stop buttons, and two implementations of
 * "what counts as an open entry" would drift within a release.
 */

/** A stop that lands before its start is a clock error, not a negative shift. */
export class TimeEntryError extends Error {
  constructor(
    public code:
      | 'already_running'
      | 'not_running'
      | 'job_not_found'
      | 'invalid_range'
      | 'job_cancelled',
    message: string
  ) {
    super(message)
    this.name = 'TimeEntryError'
  }
}

/**
 * What the web is told when a clock changes.
 *
 * Goes out on the work board channel, which already fans out to every
 * signed-in browser in the workshop, so the desk sees a clock start the
 * moment the bay taps it. Only ids travel: the listener refetches what it
 * needs, which keeps a stale frame from ever overwriting a fresher read.
 */
export type ClockEvent = {
  type: 'clock_started' | 'clock_stopped'
  organizationId: string
  technicianId: string
  serviceRecordId: string
  entryId: string
}

function announce(event: ClockEvent) {
  notificationBus.emit('workboard', event)
}

/**
 * Every technician row the signed-in account owns in this workshop.
 *
 * The web has no bearer token carrying these the way the app does, so the
 * clock buttons resolve them per request. Inactive rows are left out: a
 * deactivated technician keeps their history but cannot clock.
 */
export async function technicianIdsForUser(
  organizationId: string,
  userId: string
): Promise<string[]> {
  const rows = await db.technician.findMany({
    where: { organizationId, userId, isActive: true },
    orderBy: { sortOrder: 'asc' },
    select: { id: true },
  })
  return rows.map((r) => r.id)
}

export function durationMinutes(startedAt: Date, endedAt: Date): number {
  // Rounded, not truncated: a 59-second job is a minute of someone's day, and
  // truncating would make a shift of short jobs quietly bill as less than it
  // took. Never below zero, so a clock skew cannot produce negative labour.
  return Math.max(0, Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000))
}

/**
 * The technician's currently running entry, if any.
 *
 * Takes every technician row the user owns, because the person is the one
 * holding the phone even when the shop has given them several board lanes.
 */
export async function getOpenEntry(
  organizationId: string,
  technicianIds: string[],
  client: Pick<TxClient, 'timeEntry'> = db
) {
  if (technicianIds.length === 0) return null
  return client.timeEntry.findFirst({
    where: { organizationId, technicianId: { in: technicianIds }, endedAt: null },
    orderBy: { startedAt: 'desc' },
    select: {
      id: true,
      startedAt: true,
      technicianId: true,
      serviceRecordId: true,
      serviceRecord: { select: { id: true, title: true, status: true, vehicleId: true } },
    },
  })
}

/**
 * Minutes already banked on a job, not counting a stretch still running.
 *
 * The clock has to continue from this rather than restart at zero: a
 * technician who stops for a part and starts again has not un-worked the first
 * twenty minutes, and a display that says otherwise reads as having lost them.
 */
export async function loggedMinutes(serviceRecordId: string): Promise<number> {
  const result = await db.timeEntry.aggregate({
    where: { serviceRecordId },
    _sum: { durationMinutes: true },
  })
  return result._sum.durationMinutes ?? 0
}

/**
 * Start the clock on a job.
 *
 * One open entry per person, enforced here rather than in the schema: a
 * partial unique index on "endedAt is null" is not portable, and the rule is
 * really a product rule. A technician who taps start on a second job has
 * moved on from the first, so the open one is closed rather than refused.
 * Refusing would leave them staring at an error in a bay with oily gloves.
 *
 * A job that has not been started yet moves to In Progress with the clock.
 * The app's button says "Start work", and a job whose clock is running while
 * its stage still reads "Not started" tells the desk the opposite of what is
 * happening in the bay. A job already further along is left where it is.
 */
export async function startEntry(args: {
  organizationId: string
  technicianId: string
  technicianIds: string[]
  serviceRecordId: string
  source?: string
  /** Whose tap it was, for the log when the job moves to In Progress. */
  userId: string
}) {
  const { organizationId, technicianId, technicianIds, serviceRecordId } = args

  const job = await db.serviceRecord.findFirst({
    where: { id: serviceRecordId, organizationId },
    select: {
      id: true,
      status: true,
      title: true,
      // Enough for the board to redraw the card, as the app's own status change sends.
      vehicle: { select: { id: true, make: true, model: true, year: true, licensePlate: true } },
    },
  })
  if (!job) {
    throw new TimeEntryError('job_not_found', 'That job does not exist in this workshop.')
  }
  // Its invoice was cancelled: no more work is clocked on it.
  if (isCancelled(job.status)) {
    throw new TimeEntryError('job_cancelled', CANCELLED_JOB_REFUSAL)
  }

  return db
    .$transaction(async (tx) => {
      // One person's starts take turns. Two taps in the same moment (a phone
      // sending again on a bad signal, a phone and a browser) both saw no
      // clock running and started one each, and every minute counted twice.
      await tx.$queryRaw`
        SELECT id FROM "public"."technicians"
        WHERE id IN (${Prisma.join(technicianIds)}) ORDER BY id FOR UPDATE`

      const open = await getOpenEntry(organizationId, technicianIds, tx)

      // Tapping start on the job already running is a no-op, not a restart. The
      // alternative loses the elapsed time to a double tap on a cold morning.
      if (open?.serviceRecordId === serviceRecordId) {
        return { entry: open, open, closed: null, started: false, already: true }
      }

      const now = new Date()
      let closed = null
      if (open) {
        closed = await tx.timeEntry.update({
          where: { id: open.id },
          data: { endedAt: now, durationMinutes: durationMinutes(open.startedAt, now) },
          select: { id: true, serviceRecordId: true, durationMinutes: true },
        })
      }

      // Before the entry, so the job it returns already reads In Progress. The
      // stage changes, so a status of the workshop's own goes with it, as when
      // the app moves the stage itself. Conditional on the stage it has now,
      // not the one read above: the desk may have finished the job or marked
      // it waiting for parts since, and that is not this tap's to undo.
      const moved = NOT_STARTED.has(job.status)
        ? await tx.serviceRecord.updateMany({
            where: { id: job.id, organizationId, status: { in: [...NOT_STARTED] } },
            data: statusColumns('in-progress'),
          })
        : { count: 0 }
      const started = moved.count > 0

      const entry = await tx.timeEntry.create({
        data: {
          organizationId,
          technicianId,
          serviceRecordId,
          startedAt: now,
          source: args.source ?? 'app',
        },
        select: {
          id: true,
          startedAt: true,
          technicianId: true,
          serviceRecordId: true,
          serviceRecord: { select: { id: true, title: true, status: true } },
        },
      })

      return { entry, open, closed, started, already: false }
    })
    .then((result) => {
      if (result.already) return { entry: result.entry, closed: null }
      // After the commit, never inside it: a listener that refetches on the
      // event must find the rows already there.
      if (result.closed && result.open) {
        announce({
          type: 'clock_stopped',
          organizationId,
          technicianId: result.open.technicianId,
          serviceRecordId: result.closed.serviceRecordId,
          entryId: result.closed.id,
        })
      }
      announce({
        type: 'clock_started',
        organizationId,
        technicianId,
        serviceRecordId,
        entryId: result.entry.id,
      })
      if (result.started) {
        announceJobStatusChanged({
          organizationId,
          serviceRecordId: job.id,
          status: 'in-progress',
          serviceRecord: {
            id: job.id,
            title: job.title,
            status: 'in-progress',
            vehicle: job.vehicle,
          },
        })
        void logAudit(
          { userId: args.userId, organizationId },
          {
            action: 'service.status',
            entity: 'ServiceRecord',
            entityId: job.id,
            details: { key: 'service_status', params: { status: 'in_progress' } },
            metadata: { serviceRecordId: job.id, status: 'in-progress', via: 'time-clock' },
          }
        )
      }
      return { entry: result.entry, closed: result.closed }
    })
}

/** Stages a job sits in before anybody has worked on it: listed, or booked for a day. */
const NOT_STARTED = new Set(['pending', 'scheduled'])

/** Stop whatever is running. Idempotent: stopping nothing is not an error the app should have to handle twice. */
export async function stopEntry(args: {
  organizationId: string
  technicianIds: string[]
  note?: string
}) {
  const open = await getOpenEntry(args.organizationId, args.technicianIds)
  if (!open) {
    throw new TimeEntryError('not_running', 'No clock is running.')
  }

  const now = new Date()
  const entry = await db.timeEntry.update({
    where: { id: open.id },
    data: {
      endedAt: now,
      durationMinutes: durationMinutes(open.startedAt, now),
      // A stop that says nothing leaves the note the desk wrote while it ran.
      note: args.note?.trim() || undefined,
    },
    select: {
      id: true,
      startedAt: true,
      endedAt: true,
      durationMinutes: true,
      serviceRecordId: true,
      note: true,
    },
  })
  announce({
    type: 'clock_stopped',
    organizationId: args.organizationId,
    technicianId: open.technicianId,
    serviceRecordId: entry.serviceRecordId,
    entryId: entry.id,
  })
  return entry
}

/**
 * Stop every clock running on one job, whoever started it.
 *
 * For the moment the work itself ends: the job is finished, or parked for
 * parts. Two people can be clocked on the same job, and the one who says it
 * is done should not leave the other's clock running against it.
 *
 * Each entry is closed only if it is still open, so a technician stopping
 * their own clock in the same second is not stopped twice.
 */
export async function stopJobClocks(args: { organizationId: string; serviceRecordId: string }) {
  return stopRunning(args.organizationId, { serviceRecordId: args.serviceRecordId })
}

/**
 * Stop the clock of somebody taken off the technicians.
 *
 * Their app is signed out and the browser no longer offers them a clock, so
 * nobody is left who would stop it, and it would count hours for a person who
 * no longer works here.
 */
export async function stopTechnicianClocks(args: { organizationId: string; technicianId: string }) {
  try {
    await stopRunning(args.organizationId, { technicianId: args.technicianId })
  } catch (error) {
    // Signing their phone out comes next, and must happen whatever this does.
    console.error('[time-tracking] could not stop the clock of a removed technician', error)
  }
}

async function stopRunning(
  organizationId: string,
  whose: { serviceRecordId: string } | { technicianId: string }
) {
  const running = await db.timeEntry.findMany({
    where: { organizationId, ...whose, endedAt: null },
    select: { id: true, startedAt: true, technicianId: true, serviceRecordId: true },
  })

  const now = new Date()
  const stopped: { id: string; technicianId: string; durationMinutes: number }[] = []
  for (const entry of running) {
    const minutes = durationMinutes(entry.startedAt, now)
    const closed = await db.timeEntry.updateMany({
      where: { id: entry.id, organizationId, endedAt: null },
      data: { endedAt: now, durationMinutes: minutes },
    })
    if (closed.count === 0) continue
    stopped.push({ id: entry.id, technicianId: entry.technicianId, durationMinutes: minutes })
    announce({
      type: 'clock_stopped',
      organizationId,
      technicianId: entry.technicianId,
      serviceRecordId: entry.serviceRecordId,
      entryId: entry.id,
    })
  }
  return stopped
}

/**
 * Everything the technician clocked between two instants.
 *
 * The caller passes the range rather than the server assuming "today",
 * because the phone knows the technician's timezone and the server does not.
 * A shift that starts at 22:00 belongs to the day the technician says it does.
 */
export async function listEntries(args: {
  organizationId: string
  technicianIds: string[]
  from: Date
  to: Date
}) {
  if (args.technicianIds.length === 0) return []
  return db.timeEntry.findMany({
    where: {
      organizationId: args.organizationId,
      technicianId: { in: args.technicianIds },
      startedAt: { gte: args.from, lt: args.to },
    },
    orderBy: { startedAt: 'desc' },
    select: {
      id: true,
      startedAt: true,
      endedAt: true,
      durationMinutes: true,
      note: true,
      source: true,
      serviceRecord: {
        select: {
          id: true,
          title: true,
          vehicle: { select: { make: true, model: true, licensePlate: true } },
        },
      },
    },
  })
}

// ─── What the desk sees ─────────────────────────────────────────────────────

/** The shape the timesheet and the work order panel both read. */
export const entrySelect = {
  id: true,
  startedAt: true,
  endedAt: true,
  durationMinutes: true,
  note: true,
  source: true,
  editedAt: true,
  editedByUserId: true,
  technicianId: true,
  technician: {
    select: { id: true, name: true, color: true, user: { select: { name: true } } },
  },
  serviceRecord: {
    select: {
      id: true,
      title: true,
      status: true,
      vehicleId: true,
      customer: { select: { name: true } },
      vehicle: {
        select: {
          make: true,
          model: true,
          licensePlate: true,
          customer: { select: { name: true } },
        },
      },
    },
  },
} as const

/**
 * Every entry in the workshop that touches a window, including one that
 * started before it and is still running: a night shift that crossed
 * midnight belongs on both days' sheets, and a clock nobody stopped belongs
 * on today's until somebody does.
 */
export async function listOrgEntries(args: {
  organizationId: string
  from: Date
  to: Date
  technicianId?: string | null
}) {
  return db.timeEntry.findMany({
    where: {
      organizationId: args.organizationId,
      ...(args.technicianId ? { technicianId: args.technicianId } : {}),
      startedAt: { lt: args.to },
      OR: [{ endedAt: null }, { endedAt: { gte: args.from } }],
    },
    orderBy: { startedAt: 'asc' },
    select: entrySelect,
  })
}

/** Everyone clocked in right now, newest start first. */
export async function listRunningEntries(organizationId: string) {
  return db.timeEntry.findMany({
    where: { organizationId, endedAt: null },
    orderBy: { startedAt: 'desc' },
    select: entrySelect,
  })
}

/** Every stretch anyone has clocked on one job, oldest first. */
export async function listJobEntries(organizationId: string, serviceRecordId: string) {
  return db.timeEntry.findMany({
    where: { organizationId, serviceRecordId },
    orderBy: { startedAt: 'asc' },
    select: entrySelect,
  })
}

// ─── Corrections ────────────────────────────────────────────────────────────

/**
 * A stretch typed in by hand: a technician who forgot to clock in, or a
 * day the phone was flat. Marked `manual` so the sheet never passes it off
 * as something a clock measured.
 */
export async function createManualEntry(args: {
  organizationId: string
  technicianId: string
  serviceRecordId: string
  startedAt: Date
  endedAt: Date
  note?: string | null
  editedByUserId: string
}) {
  if (args.endedAt.getTime() <= args.startedAt.getTime()) {
    throw new TimeEntryError('invalid_range', 'The clock cannot stop before it starts.')
  }
  const [technician, job] = await Promise.all([
    db.technician.findFirst({
      where: { id: args.technicianId, organizationId: args.organizationId },
      select: { id: true },
    }),
    db.serviceRecord.findFirst({
      where: { id: args.serviceRecordId, organizationId: args.organizationId },
      select: { id: true },
    }),
  ])
  if (!technician || !job) {
    throw new TimeEntryError('job_not_found', 'That job or technician is not in this workshop.')
  }
  return db.timeEntry.create({
    data: {
      organizationId: args.organizationId,
      technicianId: args.technicianId,
      serviceRecordId: args.serviceRecordId,
      startedAt: args.startedAt,
      endedAt: args.endedAt,
      durationMinutes: durationMinutes(args.startedAt, args.endedAt),
      note: args.note?.trim() || null,
      source: 'manual',
      editedAt: new Date(),
      editedByUserId: args.editedByUserId,
    },
    select: entrySelect,
  })
}

/**
 * Correct a recorded stretch after the fact.
 *
 * Keeps the source the clock gave it and stamps who changed it, so the
 * sheet can show "recorded by the app, adjusted by Kari" rather than
 * quietly presenting an edited figure as measured. Giving a running entry
 * an end is how a manager stops a clock somebody left on.
 */
export async function updateEntry(args: {
  organizationId: string
  id: string
  startedAt: Date
  endedAt: Date | null
  note?: string | null
  editedByUserId: string
}) {
  const existing = await db.timeEntry.findFirst({
    where: { id: args.id, organizationId: args.organizationId },
    select: { id: true, technicianId: true, serviceRecordId: true, endedAt: true },
  })
  if (!existing) {
    throw new TimeEntryError('job_not_found', 'That entry no longer exists.')
  }
  if (args.endedAt && args.endedAt.getTime() <= args.startedAt.getTime()) {
    throw new TimeEntryError('invalid_range', 'The clock cannot stop before it starts.')
  }
  if (!args.endedAt && args.startedAt.getTime() > Date.now()) {
    throw new TimeEntryError('invalid_range', 'A running clock cannot start in the future.')
  }
  // Re-opening an entry would leave two clocks running for one person if
  // they have since started another, so a closed stretch stays closed.
  if (existing.endedAt && !args.endedAt) {
    throw new TimeEntryError('invalid_range', 'A stopped entry cannot be restarted.')
  }
  const entry = await db.timeEntry.update({
    where: { id: existing.id },
    data: {
      startedAt: args.startedAt,
      endedAt: args.endedAt,
      durationMinutes: args.endedAt ? durationMinutes(args.startedAt, args.endedAt) : null,
      // Left out, the note stays: stopping a clock is not a word about its note.
      note: args.note === undefined ? undefined : args.note?.trim() || null,
      editedAt: new Date(),
      editedByUserId: args.editedByUserId,
    },
    select: entrySelect,
  })
  if (!existing.endedAt && args.endedAt) {
    announce({
      type: 'clock_stopped',
      organizationId: args.organizationId,
      technicianId: existing.technicianId,
      serviceRecordId: existing.serviceRecordId,
      entryId: existing.id,
    })
  }
  return entry
}

export async function deleteEntry(organizationId: string, id: string) {
  const existing = await db.timeEntry.findFirst({
    where: { id, organizationId },
    select: {
      id: true,
      technicianId: true,
      serviceRecordId: true,
      endedAt: true,
      durationMinutes: true,
      technician: { select: { name: true } },
      serviceRecord: { select: { title: true } },
    },
  })
  if (!existing) {
    throw new TimeEntryError('job_not_found', 'That entry no longer exists.')
  }
  await db.timeEntry.delete({ where: { id: existing.id } })
  if (!existing.endedAt) {
    announce({
      type: 'clock_stopped',
      organizationId,
      technicianId: existing.technicianId,
      serviceRecordId: existing.serviceRecordId,
      entryId: existing.id,
    })
  }
  return existing
}
