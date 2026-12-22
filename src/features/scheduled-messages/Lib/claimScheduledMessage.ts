import type { Prisma } from '@/generated/prisma/client'
import { db } from '@/lib/db'

/**
 * On the row from the moment it is claimed until its send is over, so it is
 * what the workshop reads if the server stopped in between.
 */
export const SEND_INTERRUPTED =
  'The server stopped while this was being sent, so it may not have gone out'

/** How often a send says that it is still going, however slow the provider is. */
const STILL_SENDING_MS = 60 * 1000

/** Not heard from for this long, one marked as going out was interrupted. */
const INTERRUPTED_AFTER_MS = 5 * 60 * 1000

/** Whether somebody is sending the message at this moment. */
export function isBeingSent(
  message: { errorMessage: string | null; lastRunAt: Date | null },
  now: Date
): boolean {
  return (
    message.errorMessage === SEND_INTERRUPTED &&
    message.lastRunAt !== null &&
    now.getTime() - message.lastRunAt.getTime() < INTERRUPTED_AFTER_MS
  )
}

/** The messages nobody is sending at this moment: the opposite of isBeingSent. */
export function notBeingSentWhere(now: Date): Prisma.ScheduledMessageWhereInput {
  return {
    OR: [
      { errorMessage: null },
      { errorMessage: { not: SEND_INTERRUPTED } },
      { lastRunAt: null },
      { lastRunAt: { lte: new Date(now.getTime() - INTERRUPTED_AFTER_MS) } },
    ],
  }
}

/** A message as people read it: one that is going out has not failed. */
export function asShown<
  T extends { status: string; errorMessage: string | null; lastRunAt: Date | null },
>(message: T, now: Date): T {
  if (!isBeingSent(message, now)) return message
  // A repeating one can be cancelled while it goes out, and stays cancelled.
  const status = message.status === 'failed' ? 'scheduled' : message.status
  return { ...message, status, errorMessage: null }
}

/**
 * Takes a message for sending, or says that somebody else has it.
 *
 * The row must still be as it was read: one that was sent, cancelled or moved
 * since is not claimed, and of two senders only the first is. A repeating
 * message is put on its next slot here. One that goes out once is marked
 * failed until it has gone, because there is no telling afterwards whether an
 * interrupted send reached anybody: a message the workshop is told about and
 * can send again is better than one the customer gets twice, or one that says
 * it was sent and never was.
 */
export async function claimScheduledMessage(
  message: { id: string; status: string; sendAt: Date; runCount: number },
  following: Date | null,
  now: Date
): Promise<boolean> {
  const { count } = await db.scheduledMessage.updateMany({
    where: {
      id: message.id,
      status: message.status,
      sendAt: message.sendAt,
      runCount: message.runCount,
    },
    data: {
      status: following ? 'scheduled' : 'failed',
      sendAt: following ?? message.sendAt,
      lastRunAt: now,
      runCount: message.runCount + 1,
      errorMessage: SEND_INTERRUPTED,
    },
  })
  return count > 0
}

/**
 * Sends a claimed message, and keeps the claim alive until that is over: a
 * provider can take longer to answer than an interrupted send is given.
 */
export async function sendClaimed(id: string, send: () => Promise<unknown>): Promise<void> {
  const stillSending = setInterval(() => {
    db.scheduledMessage
      .updateMany({
        where: { id, errorMessage: SEND_INTERRUPTED },
        data: { lastRunAt: new Date() },
      })
      .catch(() => undefined)
  }, STILL_SENDING_MS)
  try {
    await send()
  } finally {
    clearInterval(stillSending)
  }
}
