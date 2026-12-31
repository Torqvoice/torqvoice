/**
 * Day and Week are two looks at the same place on the board. Paging to another
 * week and then choosing Day used to open the day that was left behind, with
 * none of its jobs on it, and a page opened again later came back to that
 * empty day.
 */
import type { DragEndEvent } from '@dnd-kit/core'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Technician } from '@/features/workboard/store/workboardStore'

const h = vi.hoisted(() => ({ getBoardJobs: vi.fn(), replace: vi.fn(), address: '' }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: h.replace, refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(h.address),
  usePathname: () => '/work-board',
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/workboard/Actions/boardActions', () => ({
  getBoardJobs: h.getBoardJobs,
  getUnassignedJobs: vi.fn(async () => ({ success: false })),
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
vi.mock('@/features/workboard/Components/WeekTimeline', () => ({
  // Says which days it was given, which is all this test reads.
  WeekTimeline: ({ days }: { days: string[] }) => <p data-testid="days">{days.join(' ')}</p>,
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

vi.mock('@/features/workboard/Actions/technicianActions', () => ({
  getTechnicians: vi.fn(async () => ({ success: false })),
}))
vi.mock('@/features/workboard/Actions/workBayActions', () => ({
  getWorkBays: vi.fn(async () => ({ success: false })),
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { WorkBoardClient } from '@/features/workboard/Components/WorkBoardClient'
import { WorkBoardPresenter } from '@/features/workboard/Components/WorkBoardPresenter'
import { useWorkBoardStore } from '@/features/workboard/store/workboardStore'

const ada: Technician = {
  id: 'ada',
  name: 'Ada',
  color: '#3b82f6',
  isActive: true,
  sortOrder: 0,
  dailyCapacity: 480,
  userId: null,
  organizationId: 'org-a',
}

const secondWeek = {
  id: 'second-week',
  type: 'serviceRecord',
  title: 'Clutch',
  status: 'pending',
  technicianId: 'ada',
  helperIds: [],
  workBayId: null,
  sortOrder: 0,
  startDateTime: '2026-11-24T09:00:00.000Z',
  endDateTime: '2026-11-24T10:00:00.000Z',
  promisedAt: null,
  vehicle: null,
  customerName: null,
}

function openBoard() {
  render(
    <TooltipProvider>
      <WorkBoardClient
        initialTechnicians={[ada]}
        initialWorkBays={[]}
        initialAssignments={[]}
        initialUnassigned={{ serviceRecords: [], inspections: [] }}
        initialWeekStart="2026-11-09"
        boardSettings={{ weekStartDay: 1, workDayStart: '08:00', workDayEnd: '16:00' }}
      />
    </TooltipProvider>
  )
}
function openWallScreen(initialWeekStart = '2026-11-09') {
  render(
    <TooltipProvider>
      <WorkBoardPresenter
        initialTechnicians={[ada]}
        initialAssignments={[]}
        initialWeekStart={initialWeekStart}
      />
    </TooltipProvider>
  )
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const days = () => screen.getByTestId('days').textContent
const address = () => new URL(h.replace.mock.calls.at(-1)?.[0], 'http://shop').searchParams

beforeEach(() => {
  localStorage.clear()
  // Only the clock: the page's own timers run as they do in a browser.
  vi.useFakeTimers({ toFake: ['Date'] })
  // A Wednesday.
  vi.setSystemTime(new Date('2026-11-11T10:00:00Z'))
  h.address = ''
  h.replace.mockReset()
  h.getBoardJobs.mockReset().mockResolvedValue({ success: true, data: [] })
  useWorkBoardStore.setState({ jobs: [], weekStart: '' })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the work board', () => {
  it('opens a day of the week on screen, whose jobs it has read', () => {
    openBoard()
    press('Next week')
    expect(h.getBoardJobs).toHaveBeenLastCalledWith('2026-11-16')
    press('Day')
    expect(days()).toBe('2026-11-18')
    expect(address().get('date')).toBe('2026-11-18')
    expect(address().get('week')).toBe('2026-11-16')
  })

  it('keeps the day in the address when paging a day into the next week', () => {
    h.address = 'view=day&date=2026-11-15'
    openBoard()
    press('Next day')
    expect(days()).toBe('2026-11-16')
    expect(address().get('date')).toBe('2026-11-16')
  })

  it('does not keep today in the address, so tomorrow it opens on tomorrow', () => {
    openBoard()
    press('Day')
    expect(days()).toBe('2026-11-11')
    expect(address().get('date')).toBeNull()
  })

  it('shows the week chosen last, however late an earlier one arrives', async () => {
    let answerFirst: (value: unknown) => void = () => undefined
    h.getBoardJobs
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ success: true, data: [secondWeek] })
    openBoard()
    press('Next week')
    press('Next week')
    await waitFor(() => expect(useWorkBoardStore.getState().jobs).toHaveLength(1))
    answerFirst({ success: true, data: [] })
    await Promise.resolve()
    await Promise.resolve()
    expect(useWorkBoardStore.getState().jobs).toEqual([secondWeek])
  })
})

describe('the wall screen', () => {
  it('opens a day of the week on screen, whose jobs it has read', () => {
    openWallScreen()
    press('Next')
    expect(h.getBoardJobs).toHaveBeenLastCalledWith('2026-11-16')
    press('Day')
    expect(days()).toBe('2026-11-18')
  })

  it('does not keep today in the address, so tomorrow it opens on tomorrow', () => {
    openWallScreen()
    press('Day')
    expect(address().get('period')).toBe('day')
    expect(address().get('date')).toBeNull()
  })
})
