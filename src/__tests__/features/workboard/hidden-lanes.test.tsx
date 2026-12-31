/**
 * Taking somebody off your own view of the board hides their jobs with them.
 * They used to turn up under "No technician", where moving one in time took the
 * technician off it for the whole workshop.
 */
import type { DragEndEvent } from '@dnd-kit/core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkBoardJob } from '@/features/workboard/Actions/boardActions'
import type { WeekScheduleChange } from '@/features/workboard/Components/WeekTimeline'
import type { Technician } from '@/features/workboard/store/workboardStore'

const h = vi.hoisted(() => ({
  scheduleJob: vi.fn(),
  timeline: {} as { jobs?: WorkBoardJob[]; onSchedule?: (c: WeekScheduleChange) => unknown },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/work-board',
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/workboard/Actions/boardActions', () => ({
  getBoardJobs: vi.fn(),
  getUnassignedJobs: vi.fn(),
  scheduleJob: h.scheduleJob,
  assignTechnician: vi.fn(),
  moveJob: vi.fn(),
  unassignJob: vi.fn(),
  updateServiceTimes: vi.fn(),
}))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({ timeFormat: '24h', timezone: 'UTC', weekStartDay: 1 }),
}))
vi.mock('@/features/workboard/hooks/useWorkBoardWebSocket', () => ({
  useWorkBoardWebSocket: () => undefined,
}))
vi.mock('@/features/workboard/hooks/useBoardCalendar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workboard/hooks/useBoardCalendar')>()),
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
  DndContext: (props: { onDragEnd: (event: DragEndEvent) => unknown; children: ReactNode }) => (
    <>{props.children}</>
  ),
  DragOverlay: () => null,
}))
vi.mock('@/features/workboard/Components/WeekTimeline', () => ({
  WeekTimeline: (props: {
    jobs: WorkBoardJob[]
    onSchedule: (change: WeekScheduleChange) => unknown
  }) => {
    h.timeline.jobs = props.jobs
    h.timeline.onSchedule = props.onSchedule
    return null
  },
}))
vi.mock('@/features/workboard/Components/UnassignedJobsPanel', () => ({
  UnassignedJobsPanel: () => null,
  UnassignedJobsList: () => null,
}))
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

import { TooltipProvider } from '@/components/ui/tooltip'
import { WorkBoardClient } from '@/features/workboard/Components/WorkBoardClient'
import { UNLANED } from '@/features/workboard/utils/lanes'

const technician = (id: string, name: string): Technician => ({
  id,
  name,
  color: '#3b82f6',
  isActive: true,
  sortOrder: 0,
  dailyCapacity: 480,
  userId: null,
  organizationId: 'org-a',
})
const job = (id: string, title: string, over: Partial<WorkBoardJob>): WorkBoardJob => ({
  id,
  type: 'serviceRecord',
  technicianId: null,
  helperIds: [],
  workBayId: null,
  sortOrder: 0,
  title,
  status: 'pending',
  startDateTime: '2026-11-10T09:00:00.000Z',
  endDateTime: '2026-11-10T10:00:00.000Z',
  promisedAt: null,
  vehicle: null,
  customerName: null,
  ...over,
})

const JOBS = [
  job('ada-job', 'Brake job', { technicianId: 'ada' }),
  job('nobody-job', 'Tire change', { workBayId: 'lift-1' }),
  job('left-job', 'Clutch', { technicianId: 'left-last-year' }),
]

function openBoard(preferences: Record<string, unknown>) {
  localStorage.setItem('workboard.preferences', JSON.stringify(preferences))
  render(
    <TooltipProvider>
      <WorkBoardClient
        initialTechnicians={[technician('ada', 'Ada'), technician('grace', 'Grace')]}
        initialWorkBays={[]}
        initialAssignments={JOBS}
        initialUnassigned={{ serviceRecords: [], inspections: [] }}
        initialWeekStart="2026-11-09"
        boardSettings={{ weekStartDay: 1, workDayStart: '08:00', workDayEnd: '16:00' }}
      />
    </TooltipProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  h.scheduleJob.mockReset().mockResolvedValue({ success: true })
})

describe('a technician hidden from the board', () => {
  it('takes their jobs with them instead of leaving them as nobody’s', async () => {
    openBoard({ layout: 'cards', hiddenLaneIds: ['ada'] })
    await waitFor(() => expect(screen.queryByText('Ada')).toBeNull())
    expect(screen.getByText('No technician')).toBeInTheDocument()
    expect(screen.getByText('Tire change')).toBeInTheDocument()
    expect(screen.queryByText('Brake job')).toBeNull()
  })

  it('leaves a way back when everybody is hidden', async () => {
    openBoard({ hiddenLaneIds: ['ada', 'grace', UNLANED] })
    fireEvent.click(await screen.findByRole('button', { name: 'Show all' }))
    expect(h.timeline.jobs).toHaveLength(3)
    expect(screen.queryByText(/No work bays yet/)).toBeNull()
  })
})

describe('a job whose technician has left the workshop', () => {
  it('still says who did it after being moved in time', async () => {
    openBoard({})
    const clutch = h.timeline.jobs?.find((j) => j.id === 'left-job') as WorkBoardJob
    await act(async () => {
      await h.timeline.onSchedule?.({
        job: clutch,
        laneId: UNLANED,
        start: new Date('2026-11-10T11:00:00'),
        end: new Date('2026-11-10T12:00:00'),
      })
    })
    expect(h.scheduleJob).toHaveBeenCalledTimes(1)
    expect(h.scheduleJob.mock.calls[0][0]).not.toHaveProperty('technicianId')
  })
})
