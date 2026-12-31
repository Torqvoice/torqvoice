/** A counter sale has no vehicle, and a page of its own. */
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { WorkBoardJob } from '@/features/workboard/Actions/boardActions'

// biome-ignore lint/suspicious/noEmptyBlockStatements: a stub that measures nothing
const noop = () => {}
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = noop
    unobserve = noop
    disconnect = noop
  }
)

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({ dateFormat: 'yyyy-MM-dd', timeFormat: '24h', timezone: 'UTC' }),
}))
vi.mock('@/features/team/Components/AddPersonDialog', () => ({ AddPersonDialog: () => null }))
vi.mock('@/features/workboard/Actions/technicianActions', () => ({ createTechnician: vi.fn() }))
vi.mock('@/features/workboard/Actions/boardActions', () => ({
  addJobHelper: vi.fn(),
  removeJobHelper: vi.fn(),
  assignTechnician: vi.fn(),
  scheduleJob: vi.fn(),
  checkSlotAvailability: vi.fn(),
  findNextSlot: vi.fn(),
  getTechnicianDayLoad: vi.fn(),
  setPromisedTime: vi.fn(),
  updateServiceTimes: vi.fn(),
  updateInspectionTimes: vi.fn(),
}))

import { JobDetailPopover } from '@/features/workboard/Components/JobDetailPopover'
import { useWorkBoardStore } from '@/features/workboard/store/workboardStore'

const START = '2026-07-15T08:00:00.000Z'

function openOnBoard(over: Partial<WorkBoardJob> = {}) {
  const job = {
    id: 'job-1',
    type: 'serviceRecord',
    title: 'Clutch',
    status: 'pending',
    technicianId: 'sam',
    helperIds: [],
    workBayId: null,
    sortOrder: 0,
    startDateTime: START,
    endDateTime: '2026-07-15T12:00:00.000Z',
    vehicle: { id: 'car', make: 'Volvo', model: 'V70', year: 2012, licensePlate: null },
    ...over,
  } as WorkBoardJob
  useWorkBoardStore.setState({ jobs: [job], technicians: [] })
  render(<JobDetailPopover job={job} open onOpenChange={vi.fn()} onRemove={vi.fn()} />)
}

it('opens the page of a counter sale from the board', () => {
  openOnBoard({ vehicle: null })
  expect(screen.getByRole('link', { name: /View Details/i }).getAttribute('href')).toBe(
    '/sales/job-1'
  )
})
