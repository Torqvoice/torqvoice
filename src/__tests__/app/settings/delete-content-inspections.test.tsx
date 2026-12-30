/**
 * Settings, Data, "Delete Content".
 *
 * Deleting the vehicles, or the inspection checklists, takes every inspection
 * with it. The list left Inspections unticked, so nobody was told.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const deleteContent = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: vi.fn() }) }))
vi.mock('@/features/settings/Actions/deleteContent', () => ({ deleteContent }))
vi.mock('@/features/settings/Actions/deleteAccount', () => ({ deleteAccount: vi.fn() }))
vi.mock('@/features/team/Actions/deleteWorkshop', () => ({ deleteWorkshop: vi.fn() }))
vi.mock('@/lib/auth-client', () => ({ signOut: vi.fn() }))
vi.mock('@/features/import/Components/ImportWizard', () => ({ ImportWizard: () => null }))
vi.mock('@/features/import/Components/ImportHistoryCard', () => ({ ImportHistoryCard: () => null }))
vi.mock('@/features/onboarding/Components/SampleDataCard', () => ({ SampleDataCard: () => null }))

import { DataSettings } from '@/app/(authenticated)/settings/data/data-settings'

const counts = {
  vehicles: 4,
  customers: 3,
  quotes: 2,
  inventory: 0,
  inspections: 5,
  technicians: 1,
  inspectionTemplates: 2,
  notifications: 0,
  smsMessages: 0,
  scheduledMessages: 0,
  customFields: 0,
}
function openDialog(inspections = 5) {
  render(<DataSettings contentCounts={{ ...counts, inspections }} isOwner />)
  fireEvent.click(screen.getByRole('button', { name: 'Delete Content' }))
  const dialog = within(screen.getByRole('dialog'))
  const box = (name: RegExp) => dialog.getByRole('checkbox', { name })
  return { dialog, box, inspections: () => box(/^Inspections/) }
}

beforeEach(() => {
  vi.clearAllMocks()
  deleteContent.mockResolvedValue({ success: true })
})

describe('Delete Content', () => {
  it.each([
    ['vehicles', /^Vehicles/],
    ['checklists', /^Inspection checklists/],
  ])('shows that deleting the %s deletes the inspections too', (_what, name) => {
    const { box, inspections } = openDialog()
    expect(inspections()).not.toBeChecked()

    fireEvent.click(box(name))
    expect(inspections()).toBeChecked()
    expect(inspections()).toBeDisabled()

    fireEvent.click(box(name))
    expect(inspections()).not.toBeChecked()
    expect(inspections()).toBeEnabled()
  })

  it('says nothing about inspections in a workshop that has none', () => {
    const { box, inspections } = openDialog(0)
    fireEvent.click(box(/^Vehicles/))
    expect(inspections()).not.toBeChecked()
  })

  it('deletes what is ticked once the phrase is typed', async () => {
    const { box, dialog } = openDialog()
    fireEvent.click(box(/^Vehicles/))
    fireEvent.change(dialog.getByPlaceholderText('delete my data'), {
      target: { value: 'delete my data' },
    })
    fireEvent.click(dialog.getByRole('button', { name: 'Delete 2 selected' }))
    await waitFor(() => expect(deleteContent).toHaveBeenCalled())
    expect(deleteContent.mock.calls[0][0]).toMatchObject({
      vehicles: true,
      inspections: true,
      customers: false,
    })
  })
})
