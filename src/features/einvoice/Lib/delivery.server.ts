import 'server-only'
import { db } from '@/lib/db'
import type { ConnectorContext, EInvoiceDeliveryStatus } from '@/features/integrations/Lib/types'

/** Sends younger than this are asked about; an older one that never settled is left as it is. */
const WATCH_DAYS = 14
const BATCH = 50

/**
 * Asks the access point where each of the workshop's e-invoices still on
 * its way stands, and records what changed. Run by the connector's
 * scheduled job. Returns how many changed.
 */
export async function refreshDeliveries(
  ctx: ConnectorContext,
  statusOf: (ctx: ConnectorContext, messageId: string) => Promise<EInvoiceDeliveryStatus>
): Promise<number> {
  const since = new Date(Date.now() - WATCH_DAYS * 86_400_000)
  // Every send still on its way is asked about on each run, a page at a time,
  // so ones that stay unresolved never keep newer ones from being asked. The
  // watch window bounds how many there are.
  const rows: { id: string; providerMessageId: string | null }[] = []
  let cursor: string | null = null
  for (;;) {
    const page: { id: string; providerMessageId: string | null }[] = await db.eInvoice.findMany({
      where: {
        organizationId: ctx.connection.organizationId,
        connectorId: ctx.connection.connectorId,
        status: 'sending',
        providerMessageId: { not: null },
        createdAt: { gte: since },
      },
      select: { id: true, providerMessageId: true },
      orderBy: { id: 'asc' },
      take: BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
    rows.push(...page)
    if (page.length < BATCH) break
    cursor = page[page.length - 1].id
  }
  let changed = 0
  for (const row of rows) {
    const answer = await statusOf(ctx, row.providerMessageId as string)
    if (answer.status === 'delivered') {
      await db.eInvoice.update({
        where: { id: row.id },
        data: { status: 'delivered', deliveredAt: answer.at ?? new Date(), statusDetail: null },
      })
      changed++
    } else if (answer.status === 'failed') {
      await db.eInvoice.update({
        where: { id: row.id },
        data: { status: 'failed', statusDetail: answer.detail ?? null },
      })
      changed++
    }
  }
  return changed
}
