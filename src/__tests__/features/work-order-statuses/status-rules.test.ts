/**
 * The workshop's own work order statuses.
 *
 * The promise behind them is that nothing else in the app has to know they
 * exist: the record keeps one of the four statuses it always had, and a
 * status of the workshop's own is a label under it. These pin the rules that
 * keep that true: a label can only sit under its own stage, it goes when the
 * stage moves, and the four stored values are the only ones ever written.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const serviceRecord = { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() }
const workOrderStatus = { findFirst: vi.fn() }
// No meter of the workshop's is required: completing asks nothing more.
const meterType = { findFirst: vi.fn(async () => null) }
// Nobody clocked on, unless a test says otherwise.
const timeEntry = { findMany: vi.fn(), updateMany: vi.fn() }
vi.mock('@/lib/db', () => ({ db: { serviceRecord, workOrderStatus, meterType, timeEntry } }))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: { organizationId: string; userId: string }) => Promise<unknown>) => {
    try {
      return { success: true, data: await fn({ organizationId: 'org-1', userId: 'user-1' }) }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/notification-bus', () => ({ notificationBus: { emit: vi.fn() } }))

import {
  SYSTEM_STATUSES,
  stageOf,
  statusColorClasses,
  statusColumns,
} from '@/features/work-order-statuses/Lib/stages'

const { updateServiceStatus } = await import('@/features/vehicles/Actions/serviceActions')

const READY = { id: 'st-ready', name: 'Ready for pickup', stage: 'completed' }

beforeEach(() => {
  vi.clearAllMocks()
  serviceRecord.findFirst.mockResolvedValue({ id: 'rec-1', title: 'Job', vehicleId: 'veh-1' })
  serviceRecord.update.mockResolvedValue({})
  serviceRecord.updateMany.mockResolvedValue({ count: 1 })
  workOrderStatus.findFirst.mockResolvedValue(READY)
  timeEntry.findMany.mockResolvedValue([])
  timeEntry.updateMany.mockResolvedValue({ count: 1 })
})

describe('stages', () => {
  it('draws the built-in hold at the stage it belongs to', () => {
    expect(stageOf('waiting-parts')).toBe('in-progress')
    expect(stageOf('completed')).toBe('completed')
  })

  it('reads a status it does not know as not started, rather than as nothing', () => {
    // Online booking writes 'scheduled', which no stage is called.
    expect(stageOf('scheduled')).toBe('pending')
  })

  it('falls back to a neutral colour for one it does not have', () => {
    expect(statusColorClasses('chartreuse')).toBe(statusColorClasses('slate'))
    expect(statusColorClasses(null)).toBe(statusColorClasses('slate'))
  })

  it('drops the label whenever a job moves without one', () => {
    expect(statusColumns('in-progress')).toEqual({
      status: 'in-progress',
      customStatusId: null,
      customStatusSince: null,
    })
  })
})

describe('updateServiceStatus', () => {
  it('moves a job exactly as before when no status of the workshop is named', async () => {
    const result = await updateServiceStatus('rec-1', 'completed')

    expect(result.success).toBe(true)
    expect(workOrderStatus.findFirst).not.toHaveBeenCalled()
    // Written only while the job is not cancelled, so an in-flight move
    // cannot undo a cancel.
    expect(serviceRecord.updateMany).toHaveBeenCalledWith({
      where: { id: 'rec-1', organizationId: 'org-1', status: { not: 'cancelled' } },
      data: { status: 'completed', customStatusId: null, customStatusSince: null },
    })
  })

  it('accepts each of the four stored statuses and nothing else', async () => {
    for (const status of SYSTEM_STATUSES) {
      expect((await updateServiceStatus('rec-1', status)).success).toBe(true)
    }
    const stray = await updateServiceStatus('rec-1', 'ready-for-pickup')
    expect(stray.success).toBe(false)
    expect(serviceRecord.updateMany).toHaveBeenCalledTimes(SYSTEM_STATUSES.length)
  })

  it('sets the stage and the workshop status together, with when', async () => {
    const result = await updateServiceStatus('rec-1', 'completed', 'st-ready')

    expect(result.success).toBe(true)
    const data = serviceRecord.updateMany.mock.calls[0][0].data
    expect(data).toMatchObject({ status: 'completed', customStatusId: 'st-ready' })
    expect(data.customStatusSince).toBeInstanceOf(Date)
  })

  it('looks the status up in this workshop, among the ones still in use', async () => {
    await updateServiceStatus('rec-1', 'completed', 'st-ready')

    expect(workOrderStatus.findFirst.mock.calls[0][0].where).toEqual({
      id: 'st-ready',
      organizationId: 'org-1',
      archivedAt: null,
    })
  })

  it('refuses a status filed under another stage', async () => {
    const result = await updateServiceStatus('rec-1', 'in-progress', 'st-ready')

    expect(result.success).toBe(false)
    expect(serviceRecord.updateMany).not.toHaveBeenCalled()
  })

  it('refuses one that does not exist, or belongs to somebody else', async () => {
    workOrderStatus.findFirst.mockResolvedValue(null)

    const result = await updateServiceStatus('rec-1', 'completed', 'st-other-workshop')

    expect(result.success).toBe(false)
    expect(serviceRecord.updateMany).not.toHaveBeenCalled()
  })
})

/**
 * A job marked completed at the desk left the technician's clock running on
 * it, through the night if nobody noticed. The phone has always stopped it.
 */
describe('the clocks on a job moved from the desk', () => {
  beforeEach(() => {
    serviceRecord.findFirst.mockResolvedValue({
      id: 'rec-1',
      title: 'Job',
      vehicleId: 'veh-1',
      status: 'in-progress',
    })
    timeEntry.findMany.mockResolvedValue([
      { id: 'entry-1', technicianId: 'tech-1', startedAt: new Date(Date.now() - 90 * 60_000) },
      { id: 'entry-2', technicianId: 'tech-2', startedAt: new Date(Date.now() - 30 * 60_000) },
    ])
  })

  it.each(['completed', 'waiting-parts'])('stop, everybody on it, when it is %s', async (next) => {
    await updateServiceStatus('rec-1', next)

    expect(timeEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org-1', serviceRecordId: 'rec-1', endedAt: null },
      })
    )
    expect(timeEntry.updateMany.mock.calls.map(([call]) => [call.where.id, call.data])).toEqual([
      ['entry-1', { endedAt: expect.any(Date), durationMinutes: 90 }],
      ['entry-2', { endedAt: expect.any(Date), durationMinutes: 30 }],
    ])
  })

  it('run on when it only moves back to the list, or when the move is refused', async () => {
    await updateServiceStatus('rec-1', 'pending')
    serviceRecord.updateMany.mockResolvedValue({ count: 0 })
    await updateServiceStatus('rec-1', 'completed')

    expect(timeEntry.updateMany).not.toHaveBeenCalled()
  })
})
