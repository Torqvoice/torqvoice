'use server'

import { TYPED_VEHICLE_SELECT } from '@/features/quotes/Lib/typedVehicle'
import { quoteStillValid } from '@/features/portal/Lib/quoteVisibility'
import { revalidatePath } from 'next/cache'
import { findSharedDocument } from '@/lib/share-link.server'
import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { workshopTimeZone } from '@/lib/workshop-timezone'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { type QuoteAnswer, recordQuoteResponse } from '@/features/quotes/Lib/recordQuoteResponse'
import { QUOTE_VERSION_SELECT, quoteVersion } from '@/features/quotes/Lib/quoteVersion.server'
import { z } from 'zod'

const respondToQuoteSchema = z.object({
  quoteId: z.string().min(1),
  publicToken: z.string().min(1),
  action: z.enum(['accepted', 'changes_requested', 'rejected']),
  message: z
    .string()
    .transform((text) => text.trim().slice(0, 2000))
    .optional(),
  /** The quote as the customer's page showed it. A page opened before this was sent has none. */
  version: z.string().optional(),
})

/**
 * The statuses a shared quote can be answered from. A customer who asked for
 * changes can still accept: they may have settled it by phone, or the
 * workshop has changed the quote and pointed them back at the same link. Or
 * say no, when the changes will not do.
 */
const ANSWERABLE_FROM: Record<QuoteAnswer, readonly string[]> = {
  accepted: ['draft', 'sent', 'changes_requested'],
  changes_requested: ['draft', 'sent'],
  rejected: ['draft', 'sent', 'changes_requested'],
}

/**
 * Public action — no auth required.
 * Customer accepts, turns down or requests changes on a shared quote page.
 */
export async function respondToQuote(input: unknown) {
  const data = respondToQuoteSchema.parse(input)

  // Verify the quote exists and the token matches
  const quote = await db.quote.findFirst({
    where: { id: data.quoteId, publicToken: data.publicToken },
    select: {
      id: true,
      organizationId: true,
      quoteNumber: true,
      status: true,
      validUntil: true,
      customer: { select: { name: true } },
      ...QUOTE_VERSION_SELECT,
    },
  })
  if (!quote) {
    return { success: false, error: 'Quote not found' }
  }
  // An expired link cannot answer the quote any more than it can show it.
  const shared = await findSharedDocument('quote', data.publicToken)
  if (!shared?.open) {
    return { success: false, error: 'This link has expired' }
  }

  if (!ANSWERABLE_FROM[data.action].includes(quote.status)) {
    return { success: false, error: 'This quote can no longer be updated' }
  }
  // Nor past its last valid day, which the portal refuses too.
  if (
    quote.validUntil &&
    !quoteStillValid(quote.validUntil, await workshopTimeZone(shared.organizationId))
  ) {
    return { success: false, error: 'This quote can no longer be updated' }
  }

  // The workshop changed the lines or the price after the customer opened the
  // page: they have to read it again, not agree to something they never saw.
  if (data.version && data.version !== quoteVersion(quote)) {
    return { success: false, error: 'This quote has changed', changed: true }
  }

  // Shared with the customer portal, which finds the quote by who is signed in.
  // The write checks the status again, in the same statement: a quote the
  // workshop converted since the read above, or answered in another tab, is
  // left as it is.
  const recorded = await recordQuoteResponse(quote, data.action, data.message, {
    from: ANSWERABLE_FROM[data.action],
  })
  if (!recorded) return { success: false, error: 'This quote can no longer be updated' }

  return { success: true }
}

/**
 * Authenticated — fetch quotes with customer responses (accepted / changes_requested /
 * rejected).
 */
export async function getQuoteResponses() {
  return withAuth(
    async ({ organizationId }) => {
      const quotes = await db.quote.findMany({
        where: {
          organizationId,
          OR: [
            { status: { in: ['accepted', 'changes_requested'] } },
            // Only a no the customer gave. A quote the workshop set to rejected
            // itself has no message, not even an empty one.
            { status: 'rejected', customerMessage: { not: null } },
          ],
          // A dismissed answer keeps its status, so it is left out here.
          responseDismissedAt: null,
        },
        select: {
          id: true,
          title: true,
          quoteNumber: true,
          status: true,
          customerMessage: true,
          totalAmount: true,
          updatedAt: true,
          vehicleId: true,
          customer: {
            select: { name: true },
          },
          vehicle: {
            select: { id: true, make: true, model: true, year: true },
          },
          // For a vehicle that is only on the quote; its row can convert too.
          customerId: true,
          ...TYPED_VEHICLE_SELECT,
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      })
      return quotes
    },
    { requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.QUOTES }] }
  )
}

/**
 * Authenticated — takes a customer's response off the dashboard's list.
 *
 * Nothing else: the quote keeps its status and what the customer wrote stays
 * on it. An acceptance is the customer's agreement, and a change request is
 * work still to be done; tidying the list settles neither. Taking a quote back
 * to draft to revise it is updateQuoteStatus, from the quote itself.
 */
export async function acknowledgeQuoteResponse(quoteId: string) {
  return withAuth(
    async ({ organizationId }) => {
      const quote = await db.quote.findFirst({
        where: { id: quoteId, organizationId },
      })
      if (!quote) throw new Error('Quote not found')

      await db.quote.update({
        where: { id: quoteId },
        data: { responseDismissedAt: new Date() },
      })

      // The dashboard lists responses from its own server render, so without
      // this a dismissed row stays on screen until the page is reloaded.
      revalidatePath('/')
      revalidatePath('/quotes')
      revalidatePath(`/quotes/${quoteId}`)
      return { success: true, status: quote.status }
    },
    {
      requiredPermissions: [{ action: PermissionAction.UPDATE, subject: PermissionSubject.QUOTES }],
    }
  )
}
