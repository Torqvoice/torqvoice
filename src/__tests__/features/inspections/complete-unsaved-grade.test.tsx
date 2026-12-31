/**
 * Changing a check from a pass to a defect saves nothing until the note is
 * written. The inspection cannot be completed in between: the certificate
 * would go out with the old pass on it.
 */
import type { ReactElement } from 'react'
import { ConfirmProvider } from '@/components/confirm-dialog'
import {
  act,
  fireEvent,
  render as renderBare,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/inspections/Actions/inspectionActions', () => ({
  updateInspectionItem: vi.fn(async () => ({ success: true })),
  completeInspection: vi.fn(async () => ({ success: true })),
  deleteInspection: vi.fn(),
  reopenInspection: vi.fn(),
  createQuoteFromInspection: vi.fn(),
}))
vi.mock('@/features/inspections/Actions/attachmentActions', () => ({
  addInspectionItemMedia: vi.fn(),
  removeInspectionItemMedia: vi.fn(),
}))
vi.mock('@/features/email/Actions/emailActions', () => ({ sendInspectionEmail: vi.fn() }))
vi.mock('@/features/vehicles/Components/service-page/PhotoHandoffButton', () => ({
  PhotoHandoffButton: () => null,
}))
// The parts of the page this is not about.
vi.mock('@/features/inspections/Components/InspectionShareDialog', () => ({
  InspectionShareDialog: () => null,
}))
vi.mock('@/features/messaging/Components/SendDocumentDialog', () => ({
  SendDocumentDialog: () => null,
}))
vi.mock('@/features/inspections/Components/InspectionNotesCard', () => ({
  InspectionNotesCard: () => null,
}))
vi.mock('@/features/inspections/Components/WorkOrderFromInspectionDialog', () => ({
  WorkOrderFromInspectionDialog: () => null,
}))
vi.mock('@/features/inspections/Components/InspectionFilesCard', () => ({
  InspectionFilesCard: () => null,
}))
vi.mock('@/features/inspections/Components/InspectionCertificateCard', () => ({
  InspectionCertificateCard: () => null,
}))
vi.mock('@/components/pdf-preview-dialog', () => ({ PdfPreviewDialog: () => null }))

import { updateInspectionItem } from '@/features/inspections/Actions/inspectionActions'
import {
  InspectionPageClient,
  type InspectionData,
} from '@/features/inspections/Components/InspectionPageClient'

const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

const inspection = {
  id: 'insp',
  status: 'in_progress',
  mileage: 1000,
  notes: null,
  publicToken: null,
  completedAt: null,
  createdAt: new Date('2026-05-04T10:00:00Z'),
  organizationId: 'org',
  severityScale: 'eu',
  country: null,
  vehicleCategory: null,
  nextTestDue: null,
  certificateNumber: null,
  technicianId: null,
  inspectorName: null,
  testLocation: null,
  vehicle: {
    id: 'veh',
    make: 'Volvo',
    model: 'V60',
    year: 2019,
    vin: null,
    licensePlate: null,
    mileage: 1000,
    customer: null,
  },
  template: { id: 'tpl', name: 'Annual test' },
  items: [
    {
      id: 'hose',
      name: 'Brake hose',
      section: 'Brakes',
      sortOrder: 0,
      condition: 'pass',
      notes: null,
      imageUrls: [],
      code: '1.1.12',
    },
  ],
  quotes: [],
  quoteRequests: [],
  serviceRecords: [],
} satisfies InspectionData

const openComplete = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Complete' }))
  return screen.getByRole('alertdialog')
}

// The whole inspection page is drawn here, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30000 })

describe('completing with a defect that has no note yet', () => {
  it('is refused, saying which check and why, until the note is saved', async () => {
    render(<InspectionPageClient inspection={inspection} organizationId="org" />)
    fireEvent.click(screen.getByRole('radio', { name: /^Major/ }))

    let dialog = openComplete()
    expect(within(dialog).getByRole('button', { name: 'Complete' })).toBeDisabled()
    expect(within(dialog).getByText('1.1.12 Brake hose')).toBeInTheDocument()
    expect(
      within(dialog).getByText('Describe the defect before this grade is saved.')
    ).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    const notes = screen.getByLabelText('Notes for Brake hose')
    fireEvent.change(notes, { target: { value: 'Chafed' } })
    await act(async () => void fireEvent.blur(notes))

    dialog = openComplete()
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Complete' })).toBeEnabled()
    )
  })
})

describe('completing after a save that failed', () => {
  it.each([
    ['was refused', () => Promise.resolve({ success: false as const, error: 'No' })],
    ['had no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('is refused until Save has sent it again (the save %s)', async (_, answer) => {
    render(<InspectionPageClient inspection={inspection} organizationId="org" />)
    fireEvent.click(screen.getByRole('radio', { name: /^Major/ }))
    const notes = screen.getByLabelText('Notes for Brake hose')
    // The page puts the cursor there itself, a moment after the grade.
    await waitFor(() => expect(notes).toHaveFocus())
    fireEvent.change(notes, { target: { value: 'Chafed' } })
    vi.mocked(updateInspectionItem).mockImplementationOnce(answer)
    await act(async () => notes.blur())

    let dialog = openComplete()
    expect(await within(dialog).findByText('Some changes did not save')).toBeInTheDocument()
    expect(within(dialog).getByText('1.1.12 Brake hose')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Complete' })).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Save' })))
    expect(updateInspectionItem).toHaveBeenLastCalledWith(
      'hose',
      expect.objectContaining({ condition: 'fail', notes: 'Chafed' })
    )
    dialog = openComplete()
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Complete' })).toBeEnabled()
    )
  })
})

describe('a save refused because the inspection was completed on another screen', () => {
  it('does not stand in the way once the inspection is reopened', async () => {
    const page = (status: string) => (
      <InspectionPageClient inspection={{ ...inspection, status }} organizationId="org" />
    )
    const { rerender } = render(page('in_progress'))
    vi.mocked(updateInspectionItem).mockResolvedValueOnce({ success: false, error: 'Completed' })
    await act(async () => void fireEvent.click(screen.getByRole('radio', { name: /^Not appl/ })))
    expect(screen.getByText('Some changes did not save')).toBeInTheDocument()

    rerender(page('completed'))
    rerender(page('in_progress'))
    expect(screen.queryByText('Some changes did not save')).not.toBeInTheDocument()
    expect(within(openComplete()).getByRole('button', { name: 'Complete' })).toBeEnabled()
  })
})
