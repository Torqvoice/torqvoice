'use server'

import { randomUUID } from 'crypto'
import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { revalidatePath } from 'next/cache'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { markQuoteSent } from '@/lib/document-lock.server'
import { FRESH_SHARE_LINK } from '@/lib/share-expiry'

export async function generateQuotePublicLink(quoteId: string) {
  return withAuth(
    async ({ organizationId }) => {
      const quote = await db.quote.findFirst({
        where: { id: quoteId, organizationId },
      })
      if (!quote) throw new Error('Quote not found')

      // A link the customer already has stays the one that works. A page
      // opened before it was emailed or texted still offers to make one.
      const token = quote.publicToken ?? randomUUID()
      await db.quote.update({
        where: { id: quoteId },
        data: { publicToken: token, sharedAt: new Date(), ...FRESH_SHARE_LINK },
      })
      // Handing over a link is a way of sending the quote, exactly as it is
      // for invoices: it stamps sentAt (which "lock when sent" keys off, and
      // which spends any admin unlock) and moves a draft to "sent".
      await markQuoteSent(quoteId, organizationId)

      revalidatePath(`/quotes/${quoteId}`)
      return { token, organizationId }
    },
    {
      requiredPermissions: [{ action: PermissionAction.UPDATE, subject: PermissionSubject.QUOTES }],
    }
  )
}

export async function revokeQuotePublicLink(quoteId: string) {
  return withAuth(
    async ({ organizationId }) => {
      const quote = await db.quote.findFirst({
        where: { id: quoteId, organizationId },
      })
      if (!quote) throw new Error('Quote not found')

      await db.quote.update({
        where: { id: quoteId },
        data: {
          publicToken: null,
          sharedAt: null,
          viewCount: 0,
          lastViewedAt: null,
          ...FRESH_SHARE_LINK,
        },
      })

      revalidatePath(`/quotes/${quoteId}`)
      return { revoked: true }
    },
    {
      requiredPermissions: [{ action: PermissionAction.UPDATE, subject: PermissionSubject.QUOTES }],
    }
  )
}
