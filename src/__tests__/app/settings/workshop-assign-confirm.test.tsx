/**
 * Picking a default technician offers to put them on the open work orders
 * that have nobody, and says how many that is. That rewrites many jobs at
 * once, so the question opens on "No, skip": a stray Enter must not assign
 * anyone. With none waiting there is nothing to ask.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'

// The picker is a popover Radix measures; jsdom has no ResizeObserver, and
// nothing here needs measuring.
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
Element.prototype.scrollIntoView = noop

const assignTechToUnassignedWorkOrders = vi.fn()
const countUnassignedWorkOrders = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/settings/Actions/settingsActions', () => ({ setSettings: vi.fn() }))
vi.mock('@/features/workboard/Actions/technicianActions', () => ({
  assignTechToUnassignedWorkOrders: (id: string) => assignTechToUnassignedWorkOrders(id),
  countUnassignedWorkOrders: () => countUnassignedWorkOrders(),
  createTechnician: vi.fn(),
}))

import { WorkshopSettings } from '@/app/(authenticated)/settings/workshop/workshop-settings'

describe('choosing a default technician', () => {
  beforeEach(() => {
    assignTechToUnassignedWorkOrders.mockReset()
    countUnassignedWorkOrders.mockReset()
    countUnassignedWorkOrders.mockResolvedValue({ success: true, data: { count: 3 } })
  })

  const choosePetter = async () => {
    render(<WorkshopSettings settings={{}} technicians={[{ id: 't1', name: 'Petter' }]} />, {
      wrapper: ConfirmProvider,
    })
    // The picker shows "Search technician..." but, being a combobox, has no
    // accessible name of its own.
    const picker = screen
      .getAllByRole('combobox')
      .find((box) => box.textContent?.includes('Search technician...'))
    if (!picker) throw new Error('technician picker not found')
    fireEvent.click(picker)
    fireEvent.click(await screen.findByRole('option', { name: 'Petter' }))
  }

  it('asks before assigning everyone, with focus on skip', async () => {
    await choosePetter()

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Assign to existing work orders?',
    })
    expect(dialog).toHaveTextContent(
      'Put Petter on the 3 open work orders that have no technician? Finished work orders are not changed.'
    )
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'No, skip' })).toHaveFocus()
    )

    fireEvent.click(within(dialog).getByRole('button', { name: 'No, skip' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(assignTechToUnassignedWorkOrders).not.toHaveBeenCalled()
  })

  it('asks nothing when no open work order is without a technician', async () => {
    countUnassignedWorkOrders.mockResolvedValue({ success: true, data: { count: 0 } })
    await choosePetter()

    await waitFor(() => expect(countUnassignedWorkOrders).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('option')).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})
