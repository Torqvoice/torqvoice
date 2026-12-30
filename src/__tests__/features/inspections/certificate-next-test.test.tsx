/**
 * "Next test due" on the certificate card shows only what is saved.
 *
 * A new inspection used to show a date two years ahead that nobody had picked
 * and nothing had saved, so the printed certificate had none. And after the
 * inspection was completed the date could still be changed, to no effect.
 */

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '24h',
    timezone: 'Pacific/Auckland',
  }),
}))
const updateInspectionDetails = vi.fn()
const getInspectionTechnicians = vi.fn()
vi.mock('@/features/inspections/Actions/inspectionActions', () => ({
  updateInspectionDetails: (...args: unknown[]) => updateInspectionDetails(...args),
  getInspectionTechnicians: () => getInspectionTechnicians(),
}))
// The Team dialog, which has its own tests: somebody was added in it.
vi.mock('@/features/team/Components/AddPersonDialog', () => ({
  AddPersonDialog: ({ onChanged }: { onChanged: () => void }) => (
    <button type="button" onClick={onChanged}>
      person added
    </button>
  ),
}))

import { InspectionCertificateCard } from '@/features/inspections/Components/InspectionCertificateCard'

const card = (over: { nextTestDue?: Date | null; isCompleted?: boolean } = {}) =>
  render(
    <InspectionCertificateCard
      inspection={{
        id: 'insp',
        mileage: null,
        vehicleCategory: null,
        certificateNumber: null,
        technicianId: null,
        inspectorName: null,
        testLocation: null,
        nextTestDue: over.nextTestDue ?? null,
        completedAt: over.isCompleted ? new Date('2026-05-04T10:00:00Z') : null,
        createdAt: new Date('2026-05-04T10:00:00Z'),
      }}
      technicians={[]}
      workshopAddress=""
      mileageLabel="Mileage"
      isCompleted={over.isCompleted ?? false}
    />
  )

beforeEach(() => {
  vi.clearAllMocks()
  updateInspectionDetails.mockResolvedValue({ success: true })
})

describe('the next test date on an inspection', () => {
  it('is empty until somebody picks one', () => {
    card()
    expect(screen.getByLabelText('Next test due')).toHaveValue('')
    for (const name of ['1 year', '2 years']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false')
    }
  })

  it('is saved as soon as an interval is picked', async () => {
    card()
    await userEvent.click(screen.getByRole('button', { name: '1 year' }))
    expect(screen.getByLabelText('Next test due')).not.toHaveValue('')
    // Midnight of 4 May 2027 in Auckland.
    expect(updateInspectionDetails).toHaveBeenCalledWith('insp', {
      nextTestDue: new Date('2027-05-03T12:00:00Z'),
    })
  })

  it('cannot be changed once the inspection is completed', () => {
    card({ isCompleted: true, nextTestDue: new Date('2027-05-03T12:00:00Z') })
    expect(screen.getByLabelText('Next test due')).toBeDisabled()
    expect(screen.queryByRole('button', { name: '1 year' })).toBeNull()
  })
})

describe('a person added from the certificate card', () => {
  it('is saved as the inspector right away', async () => {
    getInspectionTechnicians.mockResolvedValue({
      success: true,
      data: [{ id: 'tech-1', name: 'ZZ Anna Berg', color: '#123456' }],
    })
    card()
    await userEvent.click(screen.getByRole('button', { name: 'person added' }))
    await waitFor(() =>
      expect(updateInspectionDetails).toHaveBeenCalledWith('insp', { technicianId: 'tech-1' })
    )
  })
})
