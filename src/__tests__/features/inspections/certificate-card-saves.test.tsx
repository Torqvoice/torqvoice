/**
 * The certificate card shows what the certificate will say. It used to open
 * with a next test date two years ahead that nobody had chosen and nothing had
 * saved, and an inspector added from the card was shown there and nowhere else.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/inspections/Actions/inspectionActions', () => ({
  updateInspectionDetails: vi.fn(async () => ({ success: true })),
  getInspectionTechnicians: vi.fn(async () => ({
    success: true,
    data: [
      { id: 'jake', name: 'Jake Wilson', color: '#111111' },
      { id: 'new', name: 'Kari Moen', color: '#222222' },
    ],
  })),
}))
// Adding the person is the Team page's own dialog; here it has just been done.
vi.mock('@/features/team/Components/AddPersonDialog', () => ({
  AddPersonDialog: ({ onChanged }: { onChanged: () => void }) => (
    <button type="button" onClick={onChanged}>
      Person added
    </button>
  ),
}))

import { updateInspectionDetails } from '@/features/inspections/Actions/inspectionActions'
import { InspectionCertificateCard } from '@/features/inspections/Components/InspectionCertificateCard'

// What the open list needs and jsdom does not have.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)
Element.prototype.scrollIntoView = vi.fn()

const renderCard = (
  isCompleted = false,
  props: { vehicleCategories?: string[]; euChecklist?: boolean } = {},
  vehicleCategory: string | null = null
) =>
  render(
    <InspectionCertificateCard
      inspection={{
        id: 'insp',
        mileage: 1000,
        vehicleCategory,
        certificateNumber: null,
        technicianId: null,
        inspectorName: null,
        testLocation: null,
        nextTestDue: null,
        completedAt: isCompleted ? '2026-05-04T10:00:00Z' : null,
        createdAt: '2026-05-04T10:00:00Z',
      }}
      technicians={[{ id: 'jake', name: 'Jake Wilson', color: '#111111' }]}
      workshopAddress="12 Harbour Road"
      mileageLabel="Odometer"
      isCompleted={isCompleted}
      {...props}
    />
  )

const patches = () => vi.mocked(updateInspectionDetails).mock.calls.map((call) => call[1])

beforeEach(() => vi.clearAllMocks())

describe('the next test date', () => {
  it('is empty until somebody chooses it, and nothing waits to be saved', () => {
    renderCard()
    expect(screen.getByLabelText('Next test due')).toHaveValue('')
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save details' })).not.toBeInTheDocument()
  })

  it('is saved with one tap on an interval', async () => {
    renderCard()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: '2 years' })))
    expect(patches()).toEqual([{ nextTestDue: expect.any(Date) }])
  })

  it('cannot be typed into once the inspection is completed', () => {
    renderCard(true)
    expect(screen.getByLabelText('Next test due')).toBeDisabled()
    expect(screen.getByLabelText('Next test due')).toHaveValue('')
  })
})

describe('an inspector added from the card', () => {
  it('is saved as the inspector', async () => {
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Person added' }))
    await waitFor(() => expect(patches()).toEqual([{ technicianId: 'new' }]))
  })
})

describe('the vehicle category', () => {
  const options = () => {
    fireEvent.click(screen.getByLabelText('Vehicle category'))
    return screen.getAllByRole('option').map((option) => option.textContent)
  }

  it("is picked from the EU's list when the workshop has none of its own", () => {
    renderCard()
    expect(options()).toContain('N2 Goods vehicle, 3.5 t to 12 t')
  })

  it("is picked from the workshop's own list and saved as it is written", async () => {
    renderCard(false, { vehicleCategories: ['Class 1 light vehicle', 'Class 2 heavy vehicle'] })
    expect(options()).toEqual(['Not recorded', 'Class 1 light vehicle', 'Class 2 heavy vehicle'])
    await act(
      async () =>
        void fireEvent.click(screen.getByRole('option', { name: 'Class 2 heavy vehicle' }))
    )
    expect(patches()).toEqual([{ vehicleCategory: 'Class 2 heavy vehicle' }])
  })

  it('still shows one that is no longer on the list', () => {
    renderCard(true, { vehicleCategories: ['Class 1 light vehicle'] }, 'M1')
    expect(screen.getByLabelText('Vehicle category')).toHaveTextContent(
      'M1 Passenger car, up to 8 seats'
    )
  })
})

describe('the EU directive', () => {
  it('is cited on an EU roadworthiness test', () => {
    renderCard(false, { euChecklist: true })
    expect(screen.getByText(/Directive 2014\/45\/EU/)).toBeInTheDocument()
  })

  it('is not mentioned on any other checklist', () => {
    renderCard()
    expect(screen.queryByText(/Directive|Union/)).not.toBeInTheDocument()
    expect(screen.getByText('Printed on the inspection report.')).toBeInTheDocument()
  })
})
