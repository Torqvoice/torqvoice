/**
 * A job keeps the length it was booked for when it moves. Picking a new start
 * on the work order, or in the board's job window, used to cut a four hour
 * job to one hour and save that at once, so the technician's day looked free.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const updateServiceTimes = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({ dateFormat: 'yyyy-MM-dd', timeFormat: '24h', timezone: 'UTC' }),
}))
vi.mock('@/features/team/Components/AddPersonDialog', () => ({ AddPersonDialog: () => null }))
// A day later at the same time, which is what picking tomorrow does.
vi.mock('@/components/ui/datetime-picker', () => ({
  DateTimePicker: (props: {
    value?: Date
    placeholder?: string
    onChange?: (date: Date) => void
  }) => (
    <button
      type="button"
      onClick={() =>
        props.onChange?.(
          new Date((props.value ?? new Date('2026-12-29T09:00:00Z')).getTime() + DAY)
        )
      }
    >
      {`${props.placeholder}: ${props.value?.toISOString() ?? 'none'}`}
    </button>
  ),
}))
vi.mock('@/features/workboard/Actions/technicianActions', () => ({ createTechnician: vi.fn() }))
vi.mock('@/features/workboard/Actions/boardActions', () => ({
  addJobHelper: vi.fn(),
  removeJobHelper: vi.fn(),
  assignTechnician: vi.fn(),
  scheduleJob: vi.fn(),
  checkSlotAvailability: async () => ({
    success: true,
    data: { conflicts: [], closures: [], closedWeekday: false },
  }),
  findNextSlot: vi.fn(),
  getTechnicianDayLoad: async () => ({ success: true, data: { minutes: {}, away: {} } }),
  setPromisedTime: vi.fn(),
  updateServiceTimes: (input: unknown) => updateServiceTimes(input),
  updateInspectionTimes: vi.fn(),
}))

import { WorkOrderLayoutProvider } from '@/components/work-order-layout-context'
import { ScheduleTimesSection } from '@/features/vehicles/Components/service-edit/ScheduleTimesSection'
import type { WorkBoardJob } from '@/features/workboard/Actions/boardActions'
import { JobDetailPopover } from '@/features/workboard/Components/JobDetailPopover'
import { useWorkBoardStore } from '@/features/workboard/store/workboardStore'

const DAY = 86_400_000
const START = '2026-12-29T09:00:00.000Z'
const END = '2026-12-29T13:00:00.000Z'
const FOUR_HOURS_NEXT_DAY = {
  id: 'job-1',
  startDateTime: new Date('2026-12-30T09:00:00.000Z'),
  endDateTime: new Date('2026-12-30T13:00:00.000Z'),
}

const JOB: WorkBoardJob = {
  id: 'job-1',
  type: 'serviceRecord',
  technicianId: 'ada',
  helperIds: [],
  workBayId: null,
  sortOrder: 0,
  title: 'Timing belt',
  status: 'pending',
  startDateTime: START,
  endDateTime: END,
  promisedAt: null,
  vehicle: null,
  customerName: null,
}

const onRemove = vi.fn()
const openJob = (job: WorkBoardJob) => {
  useWorkBoardStore.getState().setJobs([job])
  render(<JobDetailPopover job={job} open onOpenChange={vi.fn()} onRemove={onRemove} />)
}

const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })

beforeEach(() => {
  updateServiceTimes.mockReset()
  updateServiceTimes.mockResolvedValue({ success: true })
  onRemove.mockClear()
})

describe('moving the start of a four hour job', () => {
  it('keeps the four hours on the work order', async () => {
    render(
      <WorkOrderLayoutProvider value={true}>
        <ScheduleTimesSection
          serviceRecordId="job-1"
          technicians={[]}
          initialStartDateTime={START}
          initialEndDateTime={END}
          initialTechnicianId={null}
          initialHelperIds={[]}
        />
      </WorkOrderLayoutProvider>
    )
    await press(/^Start Time: /)
    expect(updateServiceTimes).toHaveBeenCalledWith(FOUR_HOURS_NEXT_DAY)
  })

  it('keeps the four hours in the board’s job window', async () => {
    openJob(JOB)
    await press(/^Start Time: /)
    expect(updateServiceTimes).toHaveBeenCalledWith(FOUR_HOURS_NEXT_DAY)
  })
})

describe('the board’s job window', () => {
  it('has the hours greyed out until there is a start time, and says so', async () => {
    openJob({ ...JOB, startDateTime: null, endDateTime: null })
    expect(screen.getByRole('button', { name: '4h' })).toBeDisabled()
    expect(screen.getByText('Set a start time first.')).toBeInTheDocument()

    await press(/^Start Time: /)
    expect(updateServiceTimes).toHaveBeenLastCalledWith({
      id: 'job-1',
      startDateTime: new Date('2026-12-30T09:00:00.000Z'),
      endDateTime: new Date('2026-12-30T10:00:00.000Z'),
    })
    expect(screen.queryByText('Set a start time first.')).not.toBeInTheDocument()

    await press('4h')
    expect(updateServiceTimes).toHaveBeenLastCalledWith(FOUR_HOURS_NEXT_DAY)
  })

  it('says what its button takes off, and has no Clear that does nothing', async () => {
    openJob(JOB)
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
    await press('Take off the board')
    expect(onRemove).toHaveBeenCalledTimes(1)
  })
})
