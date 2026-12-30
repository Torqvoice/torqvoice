// @vitest-environment node
/**
 * A job dragged on the work board is a changed work order to everything that
 * follows work orders: the workshop's calendar has to move its event, and a
 * webhook subscriber is told. Rearranging a day is a dozen drags, though, so
 * none of them becomes a line in the audit log.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({
    user: { id: 'u1', name: 'Kim', email: 'k@example.com' },
  })),
  getCachedMembership: vi.fn(async () => ({ organizationId: 'org-a', role: 'owner' })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/notification-bus', () => ({ notificationBus: { emit: vi.fn() } }))
vi.mock('@/features/notifications/Lib/pushToTechnician', () => ({
  pushToTechnician: vi.fn(async () => undefined),
}))

const notifyIntegrations = vi.hoisted(() => vi.fn(async (_input: unknown) => undefined))
const dispatchWebhookEvent = vi.hoisted(() => vi.fn(async (_input: unknown) => undefined))
vi.mock('@/features/integrations/Lib/events', () => ({ notifyIntegrations }))
vi.mock('@/features/webhooks/Lib/dispatcher', () => ({ dispatchWebhookEvent }))

vi.mock('@/lib/db', () => {
  const job = {
    id: 'job-1',
    title: 'Brake service',
    status: 'scheduled',
    startDateTime: null,
    endDateTime: null,
    promisedAt: null,
    technicianId: 'andy',
    helpers: [],
    workBayId: null,
    sortOrder: 0,
    vehicle: null,
    customer: null,
    template: { name: 'Yearly' },
  }
  const db = {
    user: { findUnique: vi.fn(async () => ({ isSuperAdmin: false })) },
    auditLog: { create: vi.fn(async () => ({})) },
    technician: { findFirst: vi.fn(async () => ({ id: 'andy', name: 'Andy' })) },
    workBay: { findFirst: vi.fn(async () => ({ id: 'bay-1' })) },
    serviceRecord: {
      findFirst: vi.fn(async () => job),
      update: vi.fn(async () => job),
    },
    serviceRecordHelper: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    inspection: {
      findFirst: vi.fn(async () => job),
      update: vi.fn(async () => ({ ...job, vehicle: { customer: null } })),
    },
    // No vehicle here has had another owner.
    appSetting: { findMany: vi.fn(async () => []) },
    $queryRaw: vi.fn(async () => [{ technicianId: 'andy' }]),
    $transaction: vi.fn(async (run: (tx: unknown) => unknown) => run(db)),
  }
  return { db }
})

import { db } from '@/lib/db'
import {
  assignTechnician,
  moveJob,
  unassignJob,
} from '@/features/workboard/Actions/boardActions/assignments'
import {
  scheduleJob,
  updateServiceTimes,
} from '@/features/workboard/Actions/boardActions/scheduling'

const startDateTime = new Date('2026-11-03T09:00:00Z')
const endDateTime = new Date('2026-11-03T11:00:00Z')
const id = 'job-1'
const technicianId = 'andy'

/** Hearing is fire and forget, so give it a moment to have happened. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

beforeEach(() => {
  vi.clearAllMocks()
})

describe('a work order changed on the board', () => {
  it.each([
    [
      'dragged to another time and bay',
      () =>
        scheduleJob({ id, type: 'serviceRecord', workBayId: 'bay-1', startDateTime, endDateTime }),
    ],
    [
      'left without a technician',
      () => scheduleJob({ id, type: 'serviceRecord', technicianId: null }),
    ],
    ['stretched', () => updateServiceTimes({ id, startDateTime, endDateTime })],
    [
      'given to a technician',
      () =>
        assignTechnician({ id, technicianId, type: 'serviceRecord', startDateTime, endDateTime }),
    ],
    [
      'moved to another lane',
      () => moveJob({ id, technicianId, sortOrder: 0, type: 'serviceRecord' }),
    ],
    ['taken off the board', () => unassignJob({ id, type: 'serviceRecord' })],
  ])('is heard by integrations and webhooks once %s, without an audit row', async (_how, change) => {
    const result = await change()
    expect(result.success).toBe(true)
    await settle()
    expect(notifyIntegrations.mock.calls).toEqual([
      [{ event: 'service.update', organizationId: 'org-a', entity: 'ServiceRecord', entityId: id }],
    ])
    expect(dispatchWebhookEvent).toHaveBeenCalledTimes(1)
    expect(dispatchWebhookEvent.mock.calls[0][0]).toMatchObject({
      event: 'service.update',
      organizationId: 'org-a',
      entityId: id,
      userId: 'u1',
      data: { serviceRecordId: id, via: 'work-board' },
    })
    expect(db.auditLog.create).not.toHaveBeenCalled()
  })

  it('is not news when only its place in the lane changed', async () => {
    expect((await scheduleJob({ id, type: 'serviceRecord', sortOrder: 3 })).success).toBe(true)
    await settle()
    expect(notifyIntegrations).not.toHaveBeenCalled()
  })

  it('says nothing about an inspection, which nothing outside follows', async () => {
    const result = await scheduleJob({ id, type: 'inspection', startDateTime, endDateTime })
    expect(result.success).toBe(true)
    await settle()
    expect(notifyIntegrations).not.toHaveBeenCalled()
    expect(dispatchWebhookEvent).not.toHaveBeenCalled()
  })
})
