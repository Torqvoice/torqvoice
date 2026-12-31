'use server'

import { z } from 'zod'
import { type PortalResult, withPortalAuth } from '@/features/portal/Lib/portalAuth'
import {
  PORTAL_ANSWERABLE_FROM,
  SENT_TO_CUSTOMER,
  quoteStillValid,
} from '@/features/portal/Lib/quoteVisibility'
import { type QuoteAnswer, recordQuoteResponse } from '@/features/quotes/Lib/recordQuoteResponse'
import { QUOTE_VERSION_SELECT, quoteVersion } from '@/features/quotes/Lib/quoteVersion.server'
import { db } from '@/lib/db'
import { workshopTimeZone } from '@/lib/workshop-timezone'

const schema = z.object({
  quoteId: z.string().min(1),
  answer: z.enum(['accepted', 'changes_requested', 'rejected']),
  message: z.string().trim().max(2000).optional(),
  /** The quote as the page showed it: its version on the quote itself, its total on the home. */
  version: z.string().optional(),
  seenTotal: z.number().optional(),
})

/** Where each answer may come from. After asking for changes, a yes or a no is still open. */
const ANSWERABLE_FROM: Record<QuoteAnswer, readonly string[]> = {
  accepted: [...PORTAL_ANSWERABLE_FROM, 'changes_requested'],
  changes_requested: PORTAL_ANSWERABLE_FROM,
  rejected: [...PORTAL_ANSWERABLE_FROM, 'changes_requested'],
}

/**
 * The signed-in customer answers a quote: accepts it, asks for changes, or
 * turns it down.
 *
 * The quote is found by who is signed in, never by a share link's token: it
 * must be this customer's, in this workshop, one that reached them, not past
 * its last valid day on the workshop's calendar, and still "sent" (or, to
 * accept it after all or turn it down, "changes requested"). An answer to a quote that has
 * changed since the page was opened is not recorded: `changed` says so and
 * the page shows the quote as it is now. What happens next is the same as on
 * the shared quote page, through the same function.
 *
 * No rate limit of its own: the shared page's endpoint has none either, and
 * here a caller needs a customer session, can only reach their own quotes,
 * and a quote accepted or turned down takes no further answer, so a second call is refused.
 */
export async function respondToPortalQuote(
  input: unknown
): Promise<PortalResult<{ status: QuoteAnswer } | { changed: true }>> {
  return withPortalAuth(
    async ({ customerId, organizationId }) => {
      const data = schema.parse(input)
      if (data.answer === 'changes_requested' && !data.message) {
        throw new Error('Say what you would like changed')
      }

      const quote = await db.quote.findFirst({
        where: { id: data.quoteId, customerId, organizationId, ...SENT_TO_CUSTOMER },
        select: {
          id: true,
          organizationId: true,
          quoteNumber: true,
          ...QUOTE_VERSION_SELECT,
          status: true,
          validUntil: true,
          customer: { select: { name: true } },
        },
      })
      if (!quote) throw new Error('Quote not found')
      if (
        !ANSWERABLE_FROM[data.answer].includes(quote.status) ||
        !quoteStillValid(quote.validUntil, await workshopTimeZone(organizationId))
      ) {
        throw new Error('This quote can no longer be answered')
      }
      if (
        (data.version !== undefined && data.version !== quoteVersion(quote)) ||
        (data.seenTotal !== undefined && data.seenTotal !== quote.totalAmount)
      ) {
        return { changed: true as const }
      }

      // The check above read the quote; the write checks again in the same
      // statement, so an answer never lands on a quote the workshop has
      // converted meanwhile, and of two answers sent at once only one counts.
      const recorded = await recordQuoteResponse(quote, data.answer, data.message, {
        from: ANSWERABLE_FROM[data.answer],
      })
      if (!recorded) throw new Error('This quote can no longer be answered')
      return { status: data.answer }
    },
    { writes: true }
  )
}
