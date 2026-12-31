/**
 * @vitest-environment jsdom
 *
 * On a phone the waiting jobs open in a drawer with no board to drag them to.
 * Tapping one used to do nothing; it opens the job.
 */
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { DndContext } from '@dnd-kit/core'
import { BoardJobCard } from '@/features/workboard/Components/BoardJobCard'
import { UnassignedJobsList } from '@/features/workboard/Components/UnassignedJobsPanel'
import { useWorkBoardStore } from '@/features/workboard/store/workboardStore'
import type { WorkBoardJob } from '@/features/workboard/Actions/boardActions'

const car = { id: 'v1', make: 'Volvo', model: 'V60', year: 2019, licensePlate: 'AB 12345' }

describe('waiting jobs on a phone', () => {
  beforeEach(() => {
    useWorkBoardStore.setState({
      unassignedServiceRecords: [
        { id: 'job1', title: 'Brake pads', status: 'pending', vehicle: car },
        { id: 'sale1', title: 'Wiper blades', status: 'pending', vehicle: null },
      ],
      unassignedInspections: [
        { id: 'insp1', status: 'in_progress', vehicle: car, template: { name: 'Safety check' } },
      ],
    } as never)
  })

  it('open the job they name', () => {
    render(<UnassignedJobsList />)
    expect(screen.getByRole('link', { name: /Brake pads/ })).toHaveAttribute(
      'href',
      '/vehicles/v1/service/job1'
    )
    expect(screen.getByRole('link', { name: /Wiper blades/ })).toHaveAttribute(
      'href',
      '/sales/sale1'
    )
    expect(screen.getByRole('link', { name: /Safety check/ })).toHaveAttribute(
      'href',
      '/inspections/insp1'
    )
  })
})

it('a board card names its status the way the work order does', () => {
  const job = {
    id: 'job1',
    type: 'serviceRecord',
    title: 'Brake pads',
    status: 'waiting-parts',
    vehicle: car,
    helperIds: [],
    startDateTime: null,
    endDateTime: null,
  } as unknown as WorkBoardJob
  render(
    <DndContext>
      <BoardJobCard job={job} />
    </DndContext>
  )
  expect(screen.getByText('Waiting Parts')).toBeInTheDocument()
})
