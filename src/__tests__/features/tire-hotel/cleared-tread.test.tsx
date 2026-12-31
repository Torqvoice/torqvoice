import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const checkOutTireSet = vi.hoisted(() => vi.fn())
const updateTireSet = vi.hoisted(() => vi.fn())
vi.mock('@/features/tire-hotel/Actions/tireSetActions', () => ({ checkOutTireSet, updateTireSet }))
vi.mock('@/features/tire-hotel/Components/OwnerVehicleFields', () => ({
  OwnerVehicleFields: () => null,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import { CheckOutDialog } from '@/features/tire-hotel/Components/CheckOutDialog'
import { EditTireSetDialog } from '@/features/tire-hotel/Components/EditTireSetDialog'

beforeEach(() => {
  vi.clearAllMocks()
  checkOutTireSet.mockResolvedValue({ success: true })
  updateTireSet.mockResolvedValue({ success: true })
})

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('a tread box that was emptied again', () => {
  it('is not saved as a tire worn to nothing', async () => {
    render(
      <CheckOutDialog
        open
        onOpenChange={vi.fn()}
        tireSetId="set-1"
        reference="T-1"
        locationCode="A1"
        season="winter"
        imperial={false}
      />
    )
    type('Tread depth, Front left', '2')
    expect(screen.getByText('Replace')).toBeInTheDocument()
    type('Tread depth, Front left', '')
    // The warning goes with the number that caused it.
    expect(screen.queryByText('Replace')).not.toBeInTheDocument()

    type('Tread depth, Rear left', '7')
    fireEvent.click(screen.getByRole('button', { name: 'Check out' }))

    await waitFor(() => expect(checkOutTireSet).toHaveBeenCalled())
    expect(checkOutTireSet.mock.calls[0][0].measurements).toEqual([
      { position: 'rear_left', treadDepthMm: 7, condition: 'good' },
    ])
  })

  it('leaves a worn tire nobody measured without a number when the set is edited', async () => {
    render(
      <EditTireSetDialog
        open
        onOpenChange={vi.fn()}
        vehicles={[]}
        set={{
          id: 'set-1',
          measurements: [{ position: 'front_left', treadDepthMm: null, condition: 'replace' }],
          season: 'winter',
          studded: false,
          brand: null,
          model: null,
          size: null,
          dotCode: null,
          loadSpeedIndex: null,
          withRims: false,
          rimType: null,
          hasTpms: false,
          quantity: 4,
          notes: null,
          customer: null,
          vehicle: null,
        }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(updateTireSet).toHaveBeenCalled())
    expect(updateTireSet.mock.calls[0][0].measurements).toEqual([
      { position: 'front_left', treadDepthMm: null, condition: 'replace' },
    ])
  })
})
