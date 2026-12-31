/**
 * Jobs waiting under Unassigned Jobs may already be booked. The card says for
 * when, on the workshop's clock, and a job dropped on a technician keeps the
 * length it was booked for instead of becoming one hour.
 *
 * And a board where everybody is hidden says that, rather than that the
 * workshop has no work bays.
 *
 * Dragging in jsdom is not practical, so the drag context is a stand-in that
 * keeps the board's own `onDragEnd`.
 */
import type { DragEndEvent } from '@dnd-kit/core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkBay, WorkBoardSettings } from '@/features/workboard/Actions/boardActions'
import type { Technician } from '@/features/workboard/store/workboardStore'

const scheduleJob = vi.fn()
/** The board's own drop handler, as the drag context receives it. */
const board: { onDragEnd?: (event: DragEndEvent) => unknown } = {}

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/work-board',
}))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}))
vi.mock('@/features/workboard/Actions/boardActions', () => ({
  getBoardJobs: vi.fn(),
  getUnassignedJobs: vi.fn(),
  scheduleJob: (...args: unknown[]) => scheduleJob(...args),
  assignTechnician: vi.fn(),
  moveJob: vi.fn(),
  unassignJob: vi.fn(),
  updateServiceTimes: vi.fn(),
}))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '24h',
    timezone: 'Pacific/Auckland',
    weekStartDay: 1,
  }),
}))
vi.mock('@/features/workboard/hooks/useWorkBoardWebSocket', () => ({
  useWorkBoardWebSocket: () => undefined,
}))
vi.mock('@/features/workboard/hooks/useBoardCalendar', () => ({
  awayKey: (laneId: string, date: string) => `${laneId}|${date}`,
  useBoardCalendar: () => ({
    calendar: null,
    enabled: false,
    closedByDay: {},
    awayByLaneDay: {},
    reload: vi.fn(),
  }),
}))
vi.mock('@dnd-kit/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dnd-kit/core')>()),
  DndContext: (props: { onDragEnd: (event: DragEndEvent) => unknown; children: ReactNode }) => {
    board.onDragEnd = props.onDragEnd
    return <>{props.children}</>
  },
  DragOverlay: () => null,
}))
vi.mock('@/features/workboard/Components/WeekTimeline', () => ({
  WeekTimeline: () => <div>The week</div>,
}))
vi.mock('@/features/workboard/Components/WeekCardGrid', () => ({ WeekCardGrid: () => null }))
vi.mock('@/features/workboard/Components/TechnicianDialog', () => ({
  TechnicianDialog: () => null,
}))
vi.mock('@/features/workboard/Components/WorkBayDialog', () => ({ WorkBayDialog: () => null }))
vi.mock('@/features/workboard/Components/JobDetailPopover', () => ({
  JobDetailPopover: () => null,
}))
vi.mock('@/features/workshop-calendar/Components/TimeOffDialog', () => ({
  TimeOffDialog: () => null,
}))
vi.mock('@/features/workshop-calendar/Components/TimeOffManagerDialog', () => ({
  TimeOffManagerDialog: () => null,
}))
vi.mock('@/components/vehicle-picker-dialog', () => ({ VehiclePickerDialog: () => null }))
vi.mock('@/components/ui/drawer', () => ({
  Drawer: () => null,
  DrawerContent: () => null,
  DrawerHeader: () => null,
  DrawerTitle: () => null,
  DrawerTrigger: () => null,
}))

import { WorkBoardClient } from '@/features/workboard/Components/WorkBoardClient'

const STORAGE_KEY = 'workboard.preferences'

const technician = (id: string, name: string, sortOrder: number): Technician => ({
  id,
  name,
  color: '#3b82f6',
  isActive: true,
  sortOrder,
  dailyCapacity: 480,
  userId: null,
  organizationId: 'org-a',
})

const SETTINGS: WorkBoardSettings = { weekStartDay: 1, workDayStart: '08:00', workDayEnd: '16:00' }

const waiting = (id: string, title: string, start: string | null, end: string | null) => ({
  id,
  title,
  status: 'pending',
  startDateTime: start,
  endDateTime: end,
  vehicle: null,
})
/** 31 December 09:00 to 13:00 in Auckland, which is still the 30th in UTC. */
const BOOKED = waiting('clutch', 'Clutch', '2026-12-30T20:00:00.000Z', '2026-12-31T00:00:00.000Z')
const NOT_BOOKED = waiting('oil', 'Oil change', null, null)

const renderBoard = () =>
  render(
    <WorkBoardClient
      initialTechnicians={[technician('ada', 'Ada', 0), technician('grace', 'Grace', 1)]}
      initialWorkBays={[
        {
          id: 'lift',
          name: 'Lift 1',
          color: '#3b82f6',
          sortOrder: 0,
          dailyCapacity: 480,
          organizationId: 'org-a',
        } as WorkBay,
      ]}
      initialAssignments={[]}
      initialUnassigned={{ serviceRecords: [BOOKED, NOT_BOOKED], inspections: [] }}
      initialWeekStart="2026-12-28"
      boardSettings={SETTINGS}
    />
  )

const dropOnAda = (job: typeof BOOKED) =>
  act(async () => {
    await board.onDragEnd?.({
      active: { id: job.id, data: { current: { job, type: 'serviceRecord' } } },
      over: { id: 'ada', data: { current: { laneId: 'ada', date: '2026-12-29', week: true } } },
      activatorEvent: new Event('pointerdown'),
      delta: { x: 0, y: 0 },
    } as unknown as DragEndEvent)
  })

const bookedHours = () => {
  const { startDateTime, endDateTime } = scheduleJob.mock.calls[0][0]
  return (endDateTime.getTime() - startDateTime.getTime()) / 3_600_000
}

beforeEach(() => {
  localStorage.clear()
  scheduleJob.mockReset()
  scheduleJob.mockResolvedValue({ success: true })
})

describe('a job waiting under Unassigned Jobs', () => {
  it('says when it is booked, on the workshop’s clock', () => {
    renderBoard()
    const lines = screen.getAllByTestId('unassigned-booked')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toHaveTextContent(/09:00 – 13:00$/)
    expect(lines[0]).toHaveTextContent('2026-12-31')
  })

  it('keeps its four hours when it is dropped on a technician', async () => {
    renderBoard()
    await dropOnAda(BOOKED)
    expect(bookedHours()).toBe(4)
  })

  it('gets one hour when it had no times', async () => {
    renderBoard()
    await dropOnAda(NOT_BOOKED)
    expect(bookedHours()).toBe(1)
  })
})

describe('a board with everybody hidden', () => {
  it('says so and shows them again', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ hiddenLaneIds: ['ada', 'grace'] }))
    renderBoard()
    expect(await screen.findByText('Everything on this board is hidden.')).toBeInTheDocument()
    expect(screen.queryByText(/No work bays yet/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Show\s*\d/ })).toHaveTextContent('0/2')

    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.getByText('The week')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Show\s*\d/ })).toHaveTextContent('2/2')
  })

  it('counts only what the board shows when it is grouped by work bay', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ grouping: 'bay', hiddenLaneIds: ['ada', 'grace'] })
    )
    renderBoard()
    expect(await screen.findByText('The week')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Show\s*\d/ })).toHaveTextContent('1/1')
  })
})
