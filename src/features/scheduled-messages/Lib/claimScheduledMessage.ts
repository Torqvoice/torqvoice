import { db } from '@/lib/db'

/**
 * On the row from the moment it is claimed until its send is over, so it is
 * what the workshop reads if the server stopped in between.
 */
export const SEND_INTERRUPTED =
  'The server stopped while this was being sent, so it may not have gone out'

/** No send takes longer; past it, one still marked as going out was interrupted. */
const LONGEST_SEND_MS = 5 * 60 * 1000

/** Whether somebody is sending the message at this moment. */
export function isBeingSent(
  message: { errorMessage: string | null; lastRunAt: Date | null },
  now: Date
): boolean {
  return (
    message.errorMessage === SEND_INTERRUPTED &&
    message.lastRunAt !== null &&
    now.getTime() - message.lastRunAt.getTime() < LONGEST_SEND_MS
  )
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
