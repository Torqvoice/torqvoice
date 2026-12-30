/**
 * The board's two layouts show the same jobs. In Overview, a job given to
 * somebody without a time, and one booked on a weekend that is not shown, were
 * nowhere: not on the board, and not among the unassigned jobs either.
 */
import type { DragEndEvent } from '@dnd-kit/core'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkBoardJob } from '@/features/workboard/Actions/boardActions'
import type { Technician } from '@/features/workboard/store/workboardStore'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/work-board',
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/workboard/Actions/boardActions', () => ({
  getBoardJobs: vi.fn(),
  getUnassignedJobs: vi.fn(),
  scheduleJob: vi.fn(),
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
vi.mock('@/features/workboard/Components/WeekTimeline', () => ({ WeekTimeline: () => null }))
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
  technicianId: 'ada',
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
  job('no-time', 'Clutch', { startDateTime: null, endDateTime: null }),
  // A Saturday.
  job('saturday', 'Tire change', {
    startDateTime: '2026-11-14T09:00:00.000Z',
    endDateTime: '2026-11-14T10:00:00.000Z',
  }),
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
})

describe('the Overview layout', () => {
  it('shows a job that has a technician but no time yet', async () => {
    openBoard({ layout: 'cards' })
    expect(await screen.findByText('Not scheduled (1)')).toBeInTheDocument()
    expect(screen.getByText('Clutch')).toBeInTheDocument()
  })

  it('says when there is work on a weekend it does not show, and shows it', async () => {
    openBoard({ layout: 'cards' })
    expect(screen.queryByText('Tire change')).toBeNull()
    fireEvent.click(
      await screen.findByRole('button', { name: '1 booked on the weekend. Show weekends.' })
    )
    expect(await screen.findByText('Tire change')).toBeInTheDocument()
  })
})
