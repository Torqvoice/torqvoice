/**
 * The Status screen on the wall has every job of the day on it. Bookings and
 * inspections had no column and were left off, though the person's own count
 * included them, and a job nobody was put on yet had no row.
 */
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { WorkBoardJob } from '@/features/workboard/Actions/boardActions'
import { PresenterKanbanView } from '@/features/workboard/Components/PresenterKanbanView'
import type { Technician } from '@/features/workboard/store/workboardStore'

const DAY = '2026-09-01'
const andy: Technician = {
  id: 'andy',
  name: 'Andy',
  color: '#3b82f6',
  isActive: true,
  sortOrder: 0,
  dailyCapacity: 480,
  userId: null,
  organizationId: 'org-a',
}

function job(title: string, over: Partial<WorkBoardJob> = {}): WorkBoardJob {
  return {
    id: title,
    type: 'serviceRecord',
    title,
    status: 'pending',
    technicianId: 'andy',
    helperIds: [],
    workBayId: null,
    sortOrder: 0,
    startDateTime: `${DAY}T08:00:00`,
    endDateTime: `${DAY}T09:00:00`,
    promisedAt: null,
    vehicle: null,
    ...over,
  } as WorkBoardJob
}

const show = (jobs: WorkBoardJob[], technicians = [andy]) =>
  render(<PresenterKanbanView date={DAY} technicians={technicians} assignments={jobs} />)

/** The number beside a column's heading. */
const count = (heading: string) =>
  Number(
    within(screen.getByText(heading).parentElement as HTMLElement).getByText(/^\d+$/).textContent
  )

describe('the Status screen', () => {
  it('shows a booked job with the ones waiting to be started', () => {
    show([job('Online booking', { status: 'scheduled' })])
    expect(screen.getByText('Online booking')).toBeInTheDocument()
    expect(count('Pending')).toBe(1)
  })

  it('shows an inspection that is under way', () => {
    show([job('Yearly inspection', { type: 'inspection', status: 'in_progress' })])
    expect(screen.getByText('Yearly inspection')).toBeInTheDocument()
    expect(count('In Progress')).toBe(1)
  })

  it('shows a job on a bay that nobody has been put on', () => {
    show([job('Tire change', { technicianId: null, workBayId: 'lift-1' })])
    expect(screen.getByText('No technician')).toBeInTheDocument()
    expect(screen.getByText('Tire change')).toBeInTheDocument()
    expect(screen.queryByTestId('job-shadow')).toBeNull()
  })

  it('keeps a job in sight when its technician has left', () => {
    show([job('Clutch', { technicianId: 'gone' })], [])
    expect(screen.getByText('Clutch')).toBeInTheDocument()
  })
})
