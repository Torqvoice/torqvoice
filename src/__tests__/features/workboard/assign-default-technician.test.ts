/**
 * "Assign to existing work orders?", after choosing a default technician.
 *
 * It put the technician on every job without one, also finished jobs and jobs
 * where a name had been typed by hand, and so changed old paperwork.
 */
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/notification-bus', () => ({ notificationBus: { emit: vi.fn() } }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn() },
    technician: { findFirst: vi.fn() },
    serviceRecord: { updateMany: vi.fn() },
  },
}))

import { getCachedMembership, getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { assignTechToUnassignedWorkOrders } from '@/features/workboard/Actions/technicianActions'

beforeEach(() => {
  vi.mocked(getCachedSession).mockResolvedValue({ user: { id: 'u1', email: 'a@b.c' } } as never)
  vi.mocked(getCachedMembership).mockResolvedValue({
    organizationId: 'org-a',
    role: 'owner',
    roleId: null,
    customRole: null,
  } as never)
  vi.mocked(db.user.findUnique).mockResolvedValue({ isSuperAdmin: false } as never)
  vi.mocked(db.technician.findFirst).mockResolvedValue({ id: 't1', name: 'Petter' } as never)
  vi.mocked(db.serviceRecord.updateMany).mockResolvedValue({ count: 3 } as never)
})

it('leaves finished jobs and typed names alone', async () => {
  expect(await assignTechToUnassignedWorkOrders('t1')).toMatchObject({
    success: true,
    data: { updated: 3 },
  })
  expect(vi.mocked(db.serviceRecord.updateMany).mock.calls[0][0]).toEqual({
    where: {
      organizationId: 'org-a',
      technicianId: null,
      status: { not: 'completed' },
      OR: [{ techName: null }, { techName: '' }],
    },
    data: { technicianId: 't1', techName: 'Petter' },
  })
})
