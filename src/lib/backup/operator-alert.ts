import 'server-only'
import { type AccountMail, type AccountMailRow, sendAccountMail } from '@/lib/account-mail'
import { db } from '@/lib/db'
import { appOrigin, torqvoiceComUrl } from '@/lib/torqvoice-com'

/**
 * The mail Torqvoice itself gets when a workshop's platform backups have not
 * succeeded for too long. It has to answer the first questions on its own:
 * which workshop, who to write to, since when, and what the error is. English
 * and UTC, because it goes to the operator and never to a workshop.
 */

const HOUR = 60 * 60 * 1000

export interface OverdueFacts {
  organizationId: string
  workshopName: string
  planName: string | null
  owner: { name: string | null; email: string } | null
  lastGoodAt: Date | null
  /** When the plan last included backups again after a pause. */
  resumedAt: Date | null
  /** When the workshop first came into the cycle. */
  createdAt: Date
  failedRuns: number
  lastFailure: { at: Date; error: string | null } | null
  /** The newest run, when it is still waiting or going. */
  openRun: { status: string; since: Date } | null
  restorePoints: number
}

function when(date: Date): string {
  const text = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date)
  return `${text} UTC`
}

function lasted(from: Date, now: Date): string {
  const hours = Math.floor((now.getTime() - from.getTime()) / HOUR)
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
  return `${Math.floor(hours / 24)} days`
}

/** The workshop's Backups tab in the torqvoice.com admin, in this app's environment. */
export function workshopBackupsUrl(organizationId: string): string {
  const staging = new URL(appOrigin()).hostname.startsWith('staging.')
  return `${torqvoiceComUrl()}/auth/admin/${staging ? 'staging/' : ''}workshops/${organizationId}?tab=backups`
}

/** Exported for tests: the whole mail from the facts. */
export function overdueMail(to: string, facts: OverdueFacts, now: Date): AccountMail {
  const name = facts.workshopName.replace(/\s+/g, ' ').trim() || facts.organizationId
  // A pause after the last good backup is not time spent failing.
  const start = facts.lastGoodAt ?? facts.createdAt
  const resumed = facts.resumedAt && facts.resumedAt > start ? facts.resumedAt : null
  const duration = lasted(resumed ?? start, now)

  const rows: AccountMailRow[] = [{ label: 'Workshop', value: name }]
  if (facts.planName) rows.push({ label: 'Plan', value: facts.planName })
  if (facts.owner) {
    const { name: ownerName, email } = facts.owner
    rows.push({ label: 'Owner', value: ownerName ? `${ownerName} (${email})` : email })
  }
  rows.push({
    label: 'Last good backup',
    value: facts.lastGoodAt
      ? `${when(facts.lastGoodAt)}, ${lasted(facts.lastGoodAt, now)} ago`
      : 'None yet',
  })
  if (resumed) rows.push({ label: 'Back on the plan', value: when(resumed) })
  rows.push({ label: 'Failed runs since', value: String(facts.failedRuns) })
  if (facts.lastFailure) {
    rows.push({
      label: 'Latest error',
      value: `${facts.lastFailure.error ?? 'No reason was recorded'} (${when(facts.lastFailure.at)})`,
    })
  }
  if (facts.openRun) {
    const state = facts.openRun.status === 'running' ? 'Running' : 'Waiting in the queue'
    rows.push({ label: 'Current run', value: `${state} since ${when(facts.openRun.since)}` })
  }
  rows.push(
    { label: 'Restore points', value: String(facts.restorePoints) },
    { label: 'Workshop id', value: facts.organizationId }
  )

  return {
    to,
    subject: `Backups failing for ${name}: none for ${duration}`,
    heading: `Backups are failing for ${name}`,
    paragraphs: [
      `No backup of ${name} has succeeded for ${duration}. The app keeps trying on its own, but this one probably needs a look.`,
      { rows },
    ],
    link: { text: 'Open the workshop’s backups', url: workshopBackupsUrl(facts.organizationId) },
    notes: [
      'The workshop’s owners and administrators are told as well. This mail comes once a day until a backup succeeds.',
    ],
    reason: `backup alerts for ${new URL(appOrigin()).hostname} go to this address`,
  }
}

export async function mailOperatorOverdue(
  to: string,
  organizationId: string,
  state: { lastGoodAt: Date | null; resumedAt: Date | null; createdAt: Date },
  now: Date
): Promise<void> {
  const start = state.lastGoodAt ?? state.createdAt
  const since = state.resumedAt && state.resumedAt > start ? state.resumedAt : start
  const failed = {
    organizationId,
    kind: 'platform',
    trigger: { not: 'restore' },
    status: 'failed',
    createdAt: { gte: since },
  }
  const [organization, failedRuns, lastFailure, openRun] = await Promise.all([
    db.organization.findUnique({
      where: { id: organizationId },
      select: {
        name: true,
        subscription: { select: { plan: { select: { name: true } } } },
        platformBackup: { select: { snapshots: true } },
        members: {
          where: { role: 'owner' },
          take: 1,
          select: { user: { select: { name: true, email: true } } },
        },
      },
    }),
    db.backupRun.count({ where: failed }),
    db.backupRun.findFirst({
      where: failed,
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, finishedAt: true, error: true },
    }),
    db.backupRun.findFirst({
      where: { organizationId, kind: 'platform', status: { in: ['queued', 'running'] } },
      orderBy: { createdAt: 'desc' },
      select: { status: true, createdAt: true, startedAt: true },
    }),
  ])
  const snapshots = organization?.platformBackup?.snapshots
  await sendAccountMail(
    overdueMail(
      to,
      {
        organizationId,
        workshopName: organization?.name ?? '',
        planName: organization?.subscription?.plan.name ?? null,
        owner: organization?.members[0]?.user ?? null,
        lastGoodAt: state.lastGoodAt,
        resumedAt: state.resumedAt,
        createdAt: state.createdAt,
        failedRuns,
        lastFailure: lastFailure
          ? { at: lastFailure.finishedAt ?? lastFailure.createdAt, error: lastFailure.error }
          : null,
        openRun: openRun
          ? { status: openRun.status, since: openRun.startedAt ?? openRun.createdAt }
          : null,
        restorePoints: Array.isArray(snapshots) ? snapshots.length : 0,
      },
      now
    )
  )
}
