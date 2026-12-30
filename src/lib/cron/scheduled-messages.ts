import { CronJob } from 'cron'
import { createTranslator } from 'next-intl'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import {
  claimScheduledMessage,
  sendClaimed,
} from '@/features/scheduled-messages/Lib/claimScheduledMessage'
import {
  dispatchScheduledMessage,
  nextSendAt,
} from '@/features/scheduled-messages/Lib/dispatchScheduledMessage'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { frozenOrganizationIds, isRestoring } from '@/lib/backup/freeze'
import { createLogger } from '@/lib/logger'
import { createTickSummary } from './tick-summary'

const log = createLogger('scheduled-messages')

/** Nothing older than this is sent on a late start; it is marked failed instead. */
const MAX_LATENESS_MS = 24 * 60 * 60 * 1000

type Failure = { id: string; to: string | null; about: string }

/**
 * Says in the bell that messages did not go out, once for each run: a mail
 * server that is down fails a whole reminder campaign, and that is one thing
 * to tell the workshop. In its own language, with the way to the failed ones.
 *
 * Only what failed in this run gets here. A message that goes out once is
 * then marked failed and not tried again, so it is never said twice, and the
 * ones that failed earlier stay on the list without a word.
 */
async function tellAboutFailures(organizationId: string, failures: Failure[]) {
  try {
    const locale = await resolveDocumentLocale(organizationId)
    const messages = (await import(`../../../messages/${locale}/scheduledMessages.json`)).default
    const t = createTranslator({
      locale,
      messages: { scheduledMessages: messages },
      namespace: 'scheduledMessages.notify',
    } as Parameters<typeof createTranslator>[0]) as unknown as (
      key: string,
      values?: Record<string, string | number>
    ) => string
    const [first] = failures
    const what = failures.length === 1 ? [first.to, first.about].filter(Boolean).join(': ') : null
    await notify({
      organizationId,
      type: 'scheduled_message.failed',
      title: t('failedTitle', { count: failures.length }),
      message: [what, t('failedHint')].filter(Boolean).join('. '),
      entityType: 'ScheduledMessage',
      entityId: first.id,
      entityUrl: '/messages?tab=scheduled&show=failed',
    })
  } catch (error) {
    log.error('Could not tell the workshop about failed messages', { organizationId, err: error })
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
  const failures = new Map<string, Failure[]>()
  const failed = (message: (typeof due)[number]) => {
    const here = failures.get(message.organizationId) ?? []
    here.push({
      id: message.id,
      to: message.customer?.name || message.recipient,
      about: message.subject?.trim() || message.body.slice(0, 80),
    })
    failures.set(message.organizationId, here)
  }
  // One settings read per workshop, however many of its messages are due
  const zones = new Map<string, string>()

  for (const message of due) {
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
      log.warn('Skipped a stale message', {
        organizationId: message.organizationId,
        messageId: message.id,
      })
      // A repeating one catches up a slot a minute, which is not worth a word.
      if (!following) failed(message)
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
        where: { id: message.id },
        data: { errorMessage },
      })
      log.error('Send failed', {
        organizationId: message.organizationId,
        messageId: message.id,
        error: errorMessage,
      })
      failed(message)
    }
  }

  for (const [organizationId, here] of failures) await tellAboutFailures(organizationId, here)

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
