/**
 * @vitest-environment node
 *
 * Starting the clock on a job that has not been started moves it to In
 * Progress. The app's button says "Start work", and a running clock under a
 * stage that still read "Not started" told the desk the opposite of what was
 * happening in the bay.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

// status: what the clock's first read sees; current: the row by the time the write runs, when the desk
// changed it in between.
const state = { status: 'pending' as string, current: null as string | null }

vi.mock('@/lib/db', () => {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    timeEntry: {
      findFirst: vi.fn(async () => null),
      update: vi.fn(),
      create: vi.fn(async () => ({
        id: 'entry-1',
        startedAt: new Date(),
        technicianId: 'tech-1',
        serviceRecordId: 'job-1',
        serviceRecord: { id: 'job-1', title: 'Brake pads', status: state.current ?? state.status },
      })),
    },
    serviceRecord: {
      // Moves the row only while it is still in a stage the write names, as the database would.
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { status: { in: string[] } }
          data: { status: string }
        }) => {
          const current = state.current ?? state.status
          if (!where.status.in.includes(current)) return { count: 0 }
          state.status = data.status
          return { count: 1 }
        }
      ),
    },
  }
  return {
    db: {
      serviceRecord: {
        findFirst: vi.fn(async () => ({
          id: 'job-1',
          status: state.status,
          title: 'Brake pads',
          vehicle: {
            id: 'veh-1',
            make: 'Honda',
            model: 'Civic',
            year: 2020,
            licensePlate: 'NC-6677',
          },
        })),
      },
      $transaction: vi.fn(async (run: (t: typeof tx) => Promise<unknown>) => run(tx)),
      __tx: tx,
    },
  }
})

const logAudit = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined))
vi.mock('@/lib/audit', () => ({ logAudit }))

import { db } from '@/lib/db'
import { notificationBus } from '@/lib/notification-bus'
import { startEntry } from '@/features/time-tracking/Lib/timeEntries'

const tx = (db as unknown as { __tx: { serviceRecord: { updateMany: ReturnType<typeof vi.fn> } } })
  .__tx

let heard: { type: string; status?: string }[]
beforeEach(() => {
  vi.clearAllMocks()
  state.current = null
  heard = []
  notificationBus.removeAllListeners('workboard')
  notificationBus.on('workboard', (event: { type: string; status?: string }) => heard.push(event))
})

const start = () =>
  startEntry({
    organizationId: 'org-1',
    technicianId: 'tech-1',
    technicianIds: ['tech-1'],
    serviceRecordId: 'job-1',
    userId: 'user-1',
  })

describe('starting work on a job', () => {
  it.each([
    'pending',
    'scheduled',
  ])('moves a %s job to In Progress and tells the desk', async (from) => {
    state.status = from
    const { entry } = await start()

    expect(tx.serviceRecord.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'job-1', organizationId: 'org-1', status: { in: ['pending', 'scheduled'] } },
        // A status of the workshop's own belonged to the stage it left.
        data: { status: 'in-progress', customStatusId: null, customStatusSince: null },
      })
    )
    expect(entry.serviceRecord.status).toBe('in-progress')
    expect(heard).toContainEqual(
      expect.objectContaining({ type: 'job_status_changed', status: 'in-progress' })
    )
  })

  it.each([
    'in-progress',
    'waiting-parts',
    'completed',
  ])('leaves a job that is already %s where it is', async (from) => {
    state.status = from
    await start()

    expect(tx.serviceRecord.updateMany).not.toHaveBeenCalled()
    expect(heard.map((e) => e.type)).toEqual(['clock_started'])
  })

  it('writes the move down as the desk’s own would be, so what follows jobs hears it', async () => {
    state.status = 'pending'
    await start()
    expect(logAudit).toHaveBeenCalledTimes(1)
    expect(logAudit).toHaveBeenCalledWith(
      { userId: 'user-1', organizationId: 'org-1' },
      expect.objectContaining({ action: 'service.status', entityId: 'job-1' })
    )

    // Already under way: nothing about the job changed.
    logAudit.mockClear()
    await start()
    expect(logAudit).not.toHaveBeenCalled()
  })

  it('leaves a job the desk moved on since the clock read it', async () => {
    // Pending when the clock looked, finished by the desk before it wrote.
    state.status = 'pending'
    state.current = 'completed'
    await start()

    expect(state.current).toBe('completed')
    expect(heard.map((e) => e.type)).toEqual(['clock_started'])
  })
})

describe('starting work on a cancelled job', () => {
  it('is refused, and no clock starts', async () => {
    state.status = 'cancelled'

    await expect(start()).rejects.toMatchObject({ code: 'job_cancelled' })
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(tx.serviceRecord.updateMany).not.toHaveBeenCalled()
  })
})
