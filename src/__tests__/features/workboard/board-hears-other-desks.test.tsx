/**
 * Two desks and a wall screen have the same board open. What one desk does
 * shows on the others, without anybody reloading the page.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkBoardJob } from '@/features/workboard/Actions/boardActions'

const h = vi.hoisted(() => {
  const heard: { event?: (data: unknown) => void; resync?: () => void } = {}
  return {
    heard,
    realtime: {
      onLegacy: (_channel: string, handler: (data: unknown) => void) => {
        heard.event = handler
        return () => undefined
      },
      onResync: (handler: () => void) => {
        heard.resync = handler
        return () => undefined
      },
    },
    getBoardJobs: vi.fn(),
    getUnassignedJobs: vi.fn(),
    getTechnicians: vi.fn(),
    getWorkBays: vi.fn(),
  }
})

vi.mock('@/features/realtime/RealtimeProvider', () => ({
  useRealtime: () => h.realtime,
  useRealtimeState: () => ({ status: 'ready', me: null }),
}))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({ timezone: 'Pacific/Auckland', timeFormat: '24h', weekStartDay: 1 }),
}))
vi.mock('@/features/workboard/Actions/boardActions', () => ({
  getBoardJobs: h.getBoardJobs,
  getUnassignedJobs: h.getUnassignedJobs,
}))
vi.mock('@/features/workboard/Actions/technicianActions', () => ({
  getTechnicians: h.getTechnicians,
}))
vi.mock('@/features/workboard/Actions/workBayActions', () => ({ getWorkBays: h.getWorkBays }))

import { useWorkBoardWebSocket } from '@/features/workboard/hooks/useWorkBoardWebSocket'
import { useWorkBoardStore } from '@/features/workboard/store/workboardStore'

function job(over: Partial<WorkBoardJob> = {}): WorkBoardJob {
  return {
    id: 'brakes',
    type: 'serviceRecord',
    title: 'Brakes',
    status: 'pending',
    technicianId: 'sam',
    helperIds: [],
    workBayId: null,
    sortOrder: 0,
    startDateTime: '2026-07-14T21:00:00.000Z',
    endDateTime: '2026-07-14T23:00:00.000Z',
    vehicle: null,
    ...over,
  } as WorkBoardJob
}
const waiting = { id: 'brakes', title: 'Brakes', status: 'pending', vehicle: null }

const onBoard = () => useWorkBoardStore.getState().jobs.map((j) => j.id)
const unassigned = () => useWorkBoardStore.getState().unassignedServiceRecords.map((j) => j.id)
const hear = (event: unknown) => act(() => h.heard.event?.(event))

beforeEach(() => {
  vi.clearAllMocks()
  h.getBoardJobs.mockResolvedValue({ success: true, data: [] })
  h.getUnassignedJobs.mockResolvedValue({
    success: true,
    data: { serviceRecords: [], inspections: [] },
  })
  h.getTechnicians.mockResolvedValue({ success: true, data: [] })
  h.getWorkBays.mockResolvedValue({ success: true, data: [] })
  useWorkBoardStore.setState({
    jobs: [],
    unassignedServiceRecords: [],
    unassignedInspections: [],
    weekStart: '2026-07-13',
  })
})

describe('a job planned at another desk', () => {
  it('leaves the unassigned list and appears on the board', () => {
    useWorkBoardStore.setState({ unassignedServiceRecords: [waiting] })
    renderHook(() => useWorkBoardWebSocket())

    hear({ type: 'job_scheduled', job: job() })

    expect(onBoard()).toEqual(['brakes'])
    expect(unassigned()).toEqual([])
  })

  it('stays off a board showing another week, on the workshop’s calendar', () => {
    renderHook(() => useWorkBoardWebSocket())
    // Sunday evening in UTC is already Monday the 20th in Auckland.
    hear({
      type: 'job_scheduled',
      job: job({
        startDateTime: '2026-07-19T20:00:00.000Z',
        endDateTime: '2026-07-19T21:00:00.000Z',
      }),
    })
    expect(onBoard()).toEqual([])
  })

  it('leaves the board when it is moved to another week', () => {
    useWorkBoardStore.setState({ jobs: [job()] })
    renderHook(() => useWorkBoardWebSocket())
    hear({
      type: 'job_scheduled',
      job: job({
        startDateTime: '2026-07-21T21:00:00.000Z',
        endDateTime: '2026-07-21T23:00:00.000Z',
      }),
    })
    expect(onBoard()).toEqual([])
  })
})

describe('a job taken off the board at another desk', () => {
  it('is back in the unassigned list here', async () => {
    useWorkBoardStore.setState({ jobs: [job()] })
    h.getUnassignedJobs.mockResolvedValue({
      success: true,
      data: { serviceRecords: [waiting], inspections: [] },
    })
    renderHook(() => useWorkBoardWebSocket())

    hear({ type: 'job_unassigned', jobId: 'brakes', jobType: 'serviceRecord' })

    expect(onBoard()).toEqual([])
    await waitFor(() => expect(unassigned()).toEqual(['brakes']))
  })
})

describe('a job on another week that changes status', () => {
  it('is not offered as unassigned, since somebody has it', async () => {
    renderHook(() => useWorkBoardWebSocket())
    hear({
      type: 'job_status_changed',
      serviceRecordId: 'brakes',
      status: 'in-progress',
      serviceRecord: { ...waiting, status: 'in-progress' },
    })
    await waitFor(() => expect(h.getUnassignedJobs).toHaveBeenCalled())
    expect(unassigned()).toEqual([])
  })
})

describe('after the connection drops and comes back', () => {
  it('shows what happened in between', async () => {
    h.getBoardJobs.mockResolvedValue({ success: true, data: [job()] })
    renderHook(() => useWorkBoardWebSocket())
    act(() => h.heard.resync?.())
    await waitFor(() => expect(onBoard()).toEqual(['brakes']))
    expect(h.getBoardJobs).toHaveBeenCalledWith('2026-07-13')
  })
})
