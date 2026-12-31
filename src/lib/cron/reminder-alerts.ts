import { CronJob } from 'cron'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { sendOrgMail, getOrgFromAddress } from '@/lib/email'
import { frozenOrganizationIds, isRestoring } from '@/lib/backup/freeze'
import { createLogger } from '@/lib/logger'
import { createTickSummary } from './tick-summary'
import { vehicleName } from '@/lib/vehicle-name'
import { mileageReachedReminderIds } from '@/features/vehicles/Lib/mileageReminders.server'

const log = createLogger('reminder-alerts')

type DueReminder = {
  id: string
  title: string
  description: string | null
  dueDate: Date | null
  dueMileage: number | null
  notifyInApp: boolean
  notifyEmail: boolean
  organizationId: string | null
  customer: { id: string; name: string } | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number
    licensePlate: string | null
    customer: { name: string } | null
  } | null
}

/** What the reminder relates to: vehicle, customer, or the workshop itself. */
function targetLabel(r: DueReminder) {
  if (r.vehicle) {
    const base = `${vehicleName(r.vehicle)}`
    return r.vehicle.licensePlate ? `${base} (${r.vehicle.licensePlate})` : base
  }
  return r.customer?.name ?? null
}

function targetUrl(r: DueReminder) {
  if (r.vehicle) return `/vehicles/${r.vehicle.id}?tab=reminders`
  // The customer page has no reminders of its own, so a customer's reminder
  // is found on the reminders list rather than on a page that never shows it.
  return '/reminders'
}

/** Owners and admins receive the email. */
async function getRecipients(organizationId: string) {
  const members = await db.organizationMember.findMany({
    where: { organizationId, role: { in: ['owner', 'admin'] } },
    select: { user: { select: { email: true, name: true } } },
  })
  return members.map((m) => m.user).filter((u): u is { email: string; name: string } => !!u?.email)
}

async function sendReminderEmail(organizationId: string, reminders: DueReminder[]) {
  const recipients = await getRecipients(organizationId)
  if (recipients.length === 0) return

  // Resolving the sender reads the org's email provider settings — exactly
  // what is broken when email is misconfigured. Skip rather than invent an
  // address; the in-app notification (if chosen) has already gone out.
  let fromAddress: string
  try {
    fromAddress = await getOrgFromAddress(organizationId)
  } catch (error) {
    log.error('Could not resolve the sender; skipping the email', { organizationId, err: error })
    return
  }

  const rows = reminders
    .map(
      (r) =>
        `<li style="margin-bottom:6px;"><strong>${r.title}</strong>${
          targetLabel(r) ? ` — ${targetLabel(r)}` : ''
        }${r.vehicle?.customer ? ` · ${r.vehicle.customer.name}` : ''}${
          r.description ? `<br/><span style="color:#666;">${r.description}</span>` : ''
        }</li>`
    )
    .join('')

  const subject =
    reminders.length === 1
      ? `Reminder due: ${reminders[0].title}`
      : `${reminders.length} reminders due`

  const html = `
    <div style="font-family: sans-serif; max-width: 600px;">
      <h2 style="margin-bottom: 4px;">${subject}</h2>
      <ul style="padding-left: 18px;">${rows}</ul>
      <p style="color: #666; font-size: 13px;">Open Torqvoice to complete or reschedule the reminder.</p>
    </div>`

  for (const recipient of recipients) {
    await sendOrgMail(organizationId, {
      from: fromAddress,
      to: recipient.email,
      subject,
      html,
    })
  }
}

/**
 * Stamps a workshop's reminders as notified before anything about them goes
 * out, and gives back the ones this run got. A run held up by a slow mail
 * server is then never repeated by the next one, and a reminder completed or
 * rescheduled in the meantime stays quiet.
 *
 * It also means a server that stops between the stamp and the mail leaves
 * those reminders without an alert. They are still on the reminders list as
 * overdue, and that is better than telling everyone again every ten minutes.
 */
async function claimReminders(reminders: DueReminder[], byMileage: Set<string>, now: Date) {
  const claimed = await db.reminder.updateManyAndReturn({
    where: {
      id: { in: reminders.map((r) => r.id) },
      isCompleted: false,
      notifiedAt: null,
      // Due by its date, or by the mileage it had when it was found.
      OR: [
        { dueDate: { not: null, lte: now } },
        ...reminders
          .filter((r) => byMileage.has(r.id))
          .map((r) => ({ id: r.id, dueMileage: r.dueMileage })),
      ],
    },
    data: { notifiedAt: now },
    select: { id: true },
  })
  const ids = new Set(claimed.map((r) => r.id))
  return reminders.filter((r) => ids.has(r.id))
}

/**
 * Notifies about reminders whose due date has arrived, or whose vehicle has
 * reached the mileage they are set for, on the channels chosen when the
 * reminder was created (bell and/or email). Each reminder notifies at most
 * once; rescheduling (changing the date or the mileage) re-arms it.
 */
export async function processDueReminders(now = new Date()) {
  // A workshop being restored is left out of the query, so its reminders stay
  // due for the next run without filling the batch. organizationId is
  // nullable here, and NOT IN alone would drop the rows without one.
  const frozen = frozenOrganizationIds()
  const byMileage = new Set(await mileageReachedReminderIds({ toNotify: true }))
  const byDate = { dueDate: { not: null, lte: now } }
  const found = (await db.reminder.findMany({
    where: {
      isCompleted: false,
      notifiedAt: null,
      OR: [{ notifyInApp: true }, { notifyEmail: true }],
      AND: [
        byMileage.size ? { OR: [byDate, { id: { in: [...byMileage] } }] } : byDate,
        ...(frozen.length
          ? [{ OR: [{ organizationId: null }, { organizationId: { notIn: frozen } }] }]
          : []),
      ],
    },
    select: {
      id: true,
      title: true,
      description: true,
      dueDate: true,
      dueMileage: true,
      notifyInApp: true,
      notifyEmail: true,
      organizationId: true,
      customer: { select: { id: true, name: true } },
      vehicle: {
        select: {
          id: true,
          make: true,
          model: true,
          year: true,
          licensePlate: true,
          customer: { select: { name: true } },
        },
      },
    },
    take: 500,
  })) as DueReminder[]
  // A restore that started after the query: those reminders stay due too.
  const due = found.filter((r) => !r.organizationId || !isRestoring(r.organizationId))

  if (due.length === 0) return 0

  // Group by organization so email becomes one digest per org per run
  const byOrg = new Map<string, DueReminder[]>()
  const withoutOrg: string[] = []
  for (const r of due) {
    const orgId = r.organizationId
    if (!orgId) {
      withoutOrg.push(r.id)
      continue
    }
    const list = byOrg.get(orgId) ?? []
    list.push(r)
    byOrg.set(orgId, list)
  }

  // Nobody to tell about these: only stamped, so they do not fill the batch.
  if (withoutOrg.length > 0) {
    await db.reminder.updateMany({
      where: { id: { in: withoutOrg } },
      data: { notifiedAt: now },
    })
  }

  let notified = 0
  for (const [organizationId, dueHere] of byOrg) {
    const reminders = await claimReminders(dueHere, byMileage, now)

    // Bell: one notification per reminder, each linking to its vehicle
    for (const r of reminders) {
      if (!r.notifyInApp) continue
      await notify({
        organizationId,
        type: 'reminder.due',
        title: 'Reminder Due',
        message: targetLabel(r) ? `${r.title} — ${targetLabel(r)}` : r.title,
        entityType: 'Reminder',
        entityId: r.id,
        entityUrl: targetUrl(r),
      })
    }

    // Email: one digest for the reminders that asked for it. Best-effort and
    // isolated — a broken mail setup must not stop the other workshops.
    const emailReminders = reminders.filter((r) => r.notifyEmail)
    if (emailReminders.length > 0) {
      try {
        await sendReminderEmail(organizationId, emailReminders)
      } catch (error) {
        log.error('Email failed', { organizationId, err: error })
      }
    }

    notified += reminders.length
  }

  return notified
}

/** Hourly scan for reminders that have come due. */
export function checkDueReminders() {
  const summary = createTickSummary('Due reminders notified')
  let ticking = false
  const job = new CronJob('*/10 * * * *', async () => {
    if (ticking) return
    ticking = true
    try {
      summary.add(await processDueReminders())
    } catch (error) {
      log.error('Scan failed', { err: error })
    } finally {
      ticking = false
    }
  })
  job.start()
  log.info('Due-reminder processor started (every 10 minutes)')
}
