import { CronJob } from 'cron'
import { db } from '@/lib/db'
import {
  claimScheduledMessage,
  sendClaimed,
} from '@/features/scheduled-messages/Lib/claimScheduledMessage'
import {
  dispatchScheduledMessage,
  nextSendAt,
} from '@/features/scheduled-messages/Lib/dispatchScheduledMessage'
import { organizationTranslator } from '@/i18n/organization-translator'
import { notify } from '@/lib/notify'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { frozenOrganizationIds, isRestoring } from '@/lib/backup/freeze'
import { createLogger } from '@/lib/logger'
import { createTickSummary } from './tick-summary'

const log = createLogger('scheduled-messages')

/** Nothing older than this is sent on a late start; it is marked failed instead. */
const MAX_LATENESS_MS = 24 * 60 * 60 * 1000

type Unsent = { id: string; to: string; body: string; repeats: boolean }

/**
 * Tells the workshop, in its bell, what did not go out in this run.
 *
 * Nobody is looking when a scheduled message fails, and the customer it was
 * for will not call to say it never came. One line for a whole campaign, not
 * one for each of its customers.
 */
async function tellUnsent(organizationId: string, unsent: Unsent[]) {
  try {
    const t = await organizationTranslator(organizationId, 'scheduledMessages')
    const [first] = unsent
    await notify({
      organizationId,
      type: 'scheduled_message.failed',
      title: t('failed.title', { count: unsent.length }),
      message:
        unsent.length === 1
          ? [first.to, first.body.slice(0, 100)].filter(Boolean).join(': ')
          : `${[...new Set(unsent.map((m) => m.to).filter(Boolean))].slice(0, 3).join(', ')} …`,
      entityType: 'ScheduledMessage',
      entityId: first.id,
      // A repeating message stays among the upcoming ones, with its reason.
      entityUrl: unsent.every((m) => m.repeats)
        ? '/messages?tab=scheduled'
        : '/messages?tab=scheduled&show=failed',
    })
  } catch (error) {
    log.error('Could not tell the workshop about unsent messages', { organizationId, err: error })
  }
}

/**
 * Send everything whose time has come.
 *
 * Each message is isolated: one broken address must not hold up the rest of
 * the queue. A repeating message rolls forward to its next slot whether the
 * send worked or not, so a single failure doesn't stop the series.
 */
export async function processDueMessages(now = new Date()): Promise<number> {
  // A workshop being restored is left out of the query, so its messages
  // cannot fill the batch; the next tick after the restore sends them.
  const frozen = frozenOrganizationIds()
  const due = await db.scheduledMessage.findMany({
    where: {
      status: 'scheduled',
      sendAt: { lte: now },
      ...(frozen.length ? { organizationId: { notIn: frozen } } : {}),
    },
    select: {
      id: true,
      status: true,
      channel: true,
      subject: true,
      body: true,
      recipient: true,
      organizationId: true,
      customerId: true,
      vehicleId: true,
      sendAt: true,
      frequency: true,
      endDate: true,
      runCount: true,
      customer: { select: { name: true } },
    },
    orderBy: { sendAt: 'asc' },
    take: 200,
  })

  let sent = 0
  // One settings read per workshop, however many of its messages are due
  const zones = new Map<string, string>()
  const unsent = new Map<string, Unsent[]>()

  for (const { customer, ...message } of due) {
    const notSent = (repeats: boolean) => {
      const { id, organizationId, recipient, subject, body } = message
      const to = customer?.name ?? recipient ?? ''
      const entry = { id, to, body: subject?.trim() || body, repeats }
      unsent.set(organizationId, [...(unsent.get(organizationId) ?? []), entry])
    }
    // A restore that started after the query: left as it is for a tick after.
    if (isRestoring(message.organizationId)) continue
    const isStale = now.getTime() - message.sendAt.getTime() > MAX_LATENESS_MS
    let timeZone = zones.get(message.organizationId)
    if (!timeZone) {
      timeZone = await workshopTimeZone(message.organizationId)
      zones.set(message.organizationId, timeZone)
    }
    const following = nextSendAt(message.sendAt, message.frequency, message.endDate, timeZone)

    if (isStale) {
      // A day late is no longer the message the workshop meant to send, so it
      // is recorded as missed rather than delivered out of context.
      const { count } = await db.scheduledMessage.updateMany({
        where: { id: message.id, status: 'scheduled', sendAt: message.sendAt },
        data: {
          status: following ? 'scheduled' : 'failed',
          sendAt: following ?? message.sendAt,
          lastRunAt: now,
          errorMessage: 'Missed its send window and was skipped',
        },
      })
      if (count === 0) continue
      notSent(!!following)
      log.warn('Skipped a stale message', {
        organizationId: message.organizationId,
        messageId: message.id,
      })
      continue
    }

    // Claimed before it goes out: a batch can take longer than the minute to
    // the next tick, and be cancelled in the middle.
    if (!(await claimScheduledMessage(message, following, new Date()))) continue

    // The claim has moved a repeating message on already, so what follows says
    // how it went and leaves its status alone: it may be cancelled by now.
    try {
      await sendClaimed(message.id, () => dispatchScheduledMessage(message))
      await db.scheduledMessage.updateMany({
        where: { id: message.id },
        data: { ...(following ? {} : { status: 'sent' }), sentAt: now, errorMessage: null },
      })
      sent++
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      await db.scheduledMessage.updateMany({
        where: { id: message.id, runCount: message.runCount + 1 },
        // The claim counted it as a run, and the list shows runs as times sent.
        data: { errorMessage, runCount: message.runCount },
      })
      notSent(!!following)
      log.error('Send failed', {
        organizationId: message.organizationId,
        messageId: message.id,
        error: errorMessage,
      })
    }
  }

  for (const [organizationId, messages] of unsent) await tellUnsent(organizationId, messages)

  return sent
}

/** Minute-by-minute scan, so a message goes out on the minute it was set for. */
export function processScheduledMessages() {
  const summary = createTickSummary('Scheduled messages sent')
  let ticking = false
  const job = new CronJob('* * * * *', async () => {
    // A big batch can outlast the minute; the next tick waits its turn.
    if (ticking) return
    ticking = true
    try {
      summary.add(await processDueMessages())
    } catch (error) {
      log.error('Scan failed', { err: error })
    } finally {
      ticking = false
    }
  })
  job.start()
  log.info('Scheduled-message processor started (every minute)')
}
