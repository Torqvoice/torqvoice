/**
 * The vehicle's list of observations. One that was put on a work order stays
 * in it, says which job it is on, cannot be put on a second one, and can be
 * opened again when the customer says no.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/features/vehicles/Actions/getFindingRows', () => ({ getFindingRows: vi.fn() }))
vi.mock('@/components/infinite-list/use-infinite-rows', () => ({
  useInfiniteRows: ({ initial }: { initial: { rows: unknown[] } }) => ({
    rows: initial.rows,
    total: initial.rows.length,
  }),
}))
vi.mock('@/components/infinite-list/infinite-list-footer', () => ({
  InfiniteListCount: () => null,
  InfiniteListFooter: () => null,
  InfiniteTableFooter: () => null,
}))

import { FindingsTable } from '@/app/(authenticated)/vehicles/[id]/findings-table'

const row = (id: string, description: string, job: { id: string; title: string } | null) => ({
  id,
  description,
  severity: 'needs_work',
  status: job ? 'resolved' : 'open',
  notes: null,
  imageUrls: [],
  createdAt: new Date('2026-11-02T10:00:00Z'),
  serviceRecord: null,
  resolvedServiceRecord: job,
})

function renderTable() {
  const onCreateWorkOrder = vi.fn()
  const onReopenFinding = vi.fn()
  const initial = {
    rows: [
      row('f1', 'Front pads worn', null),
      row('f2', 'Tyres worn', { id: 'job-7', title: '#1007 - AB123' }),
    ],
    nextCursor: null,
    total: 2,
  }
  render(
    <FindingsTable
      vehicleId="v1"
      initial={initial as unknown as Parameters<typeof FindingsTable>[0]['initial']}
      onEditFinding={vi.fn()}
      onDeleteFinding={vi.fn()}
      onReopenFinding={onReopenFinding}
      onCreateWorkOrder={onCreateWorkOrder}
    />
  )
  const table = within(screen.getByRole('table'))
  const line = (text: string) => {
    const tr = table.getByText(text).closest('tr')
    if (!tr) throw new Error(`no row for ${text}`)
    return within(tr)
  }
  return { table, line, onCreateWorkOrder, onReopenFinding }
}

describe("the vehicle's observations", () => {
  it('says which work order an observation is on', () => {
    const { line } = renderTable()

    expect(line('Tyres worn').getByRole('link')).toHaveTextContent('On work order: #1007 - AB123')
    expect(line('Tyres worn').getByRole('link')).toHaveAttribute(
      'href',
      '/vehicles/v1/service/job-7'
    )
  })

  it('offers only the open ones for a new work order', () => {
    const { table, line, onCreateWorkOrder } = renderTable()

    expect(line('Tyres worn').getByRole('checkbox')).toBeDisabled()
    fireEvent.click(table.getByRole('checkbox', { name: 'Select all shown' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create Work Order (1)' }))

    expect(onCreateWorkOrder.mock.calls[0][0].map((f: { id: string }) => f.id)).toEqual(['f1'])
  })

  it('opens one again from its menu, and offers that for no open one', async () => {
    const { line, onReopenFinding } = renderTable()

    fireEvent.contextMenu(line('Front pads worn').getByText('Front pads worn'))
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Mark as open' })).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })

    fireEvent.contextMenu(line('Tyres worn').getByText('Tyres worn'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Mark as open' }))
    expect(onReopenFinding).toHaveBeenCalledWith('f2')
  })
})
