/**
 * The scheduled check of e-invoices still on their way asks about every one
 * of them on each run, not only the oldest fifty: sends the access point has
 * nothing new on must not keep newer ones from being asked.
 */
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  db: { eInvoice: { findMany: vi.fn(), update: vi.fn() } },
}))

import { db } from '@/lib/db'
import { refreshDeliveries } from '@/features/einvoice/Lib/delivery.server'

const ctx = {
  connection: { organizationId: 'org1', connectorId: 'billit' },
} as unknown as Parameters<typeof refreshDeliveries>[0]

// 120 sends on their way, served a page at a time as the database would.
const pending = Array.from({ length: 120 }, (_, i) => ({
  id: `e${String(i).padStart(3, '0')}`,
  providerMessageId: `m${i}`,
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(db.eInvoice.findMany).mockImplementation((async (args: {
    take: number
    cursor?: { id: string }
    skip?: number
  }) => {
    const from = args.cursor ? pending.findIndex((r) => r.id === args.cursor?.id) + 1 : 0
    return pending.slice(from, from + args.take)
  }) as never)
})

it('asks about every send still on its way, so the newest is not starved by the oldest', async () => {
  // The oldest fifty never settle; the newest one has been delivered.
  const statusOf = vi.fn(async (_ctx: unknown, messageId: string) =>
    messageId === 'm119'
      ? ({ status: 'delivered', at: new Date('2027-01-15T09:00:00Z') } as const)
      : ({ status: 'unknown' } as const)
  )
  const changed = await refreshDeliveries(ctx, statusOf)
  expect(statusOf).toHaveBeenCalledTimes(120)
  expect(changed).toBe(1)
  expect(db.eInvoice.update).toHaveBeenCalledWith({
    where: { id: 'e119' },
    data: {
      status: 'delivered',
      deliveredAt: new Date('2027-01-15T09:00:00Z'),
      statusDetail: null,
    },
  })
})
