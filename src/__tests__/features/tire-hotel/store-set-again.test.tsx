/**
 * A set that was handed out goes back on a shelf from its own page: the same
 * record is stored again, and neither the tires nor their owner are asked for.
 */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

const actions = vi.hoisted(() => ({
  checkInTireSet: vi.fn(),
  getReturningSets: vi.fn(),
  returnTireSet: vi.fn(),
}))
vi.mock('@/features/tire-hotel/Actions/tireSetActions', () => actions)
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/lib/use-format-date', () => ({ useFormatDate: () => ({ formatDate: () => '' }) }))
vi.mock('@/components/currency-settings-context', () => ({ useFormatCurrency: () => String }))
vi.mock('@/features/tire-hotel/Components/LocationPicker', () => ({
  LocationPicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange('l-1')}>
      A-1
    </button>
  ),
}))

import { CheckInDialog } from '@/features/tire-hotel/Components/CheckInDialog'

it('stores the same set again', async () => {
  actions.returnTireSet.mockResolvedValue({
    success: true,
    data: { id: 's-1', reference: 'T-1', locationCode: 'A-1' },
  })
  const user = userEvent.setup()
  render(
    <CheckInDialog
      open
      onOpenChange={vi.fn()}
      imperial={false}
      locations={[{ id: 'l-1', code: 'A-1', warehouseName: 'Main' } as never]}
      returningSet={{
        id: 's-1',
        reference: 'T-1',
        season: 'winter',
        studded: false,
        brand: 'Nokian',
        model: null,
        size: '205/55 R16',
        quantity: 2,
        withRims: true,
        hasTpms: false,
        checkedOutAt: new Date('2026-04-01T10:00:00Z'),
        // Nobody on file: such a set never showed under "Stored here before".
        vehicleId: null,
        customerId: null,
        vehicle: null,
        customer: null,
        measurements: [],
      }}
    />
  )

  expect(await screen.findByText(/Nokian/)).toBeInTheDocument()
  expect(screen.queryByText('Select customer')).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: 'A-1' }))
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: 'Store again' }))

  await waitFor(() =>
    expect(actions.returnTireSet).toHaveBeenCalledWith(
      expect.objectContaining({ id: 's-1', locationId: 'l-1', quantity: 2 })
    )
  )
  expect(actions.checkInTireSet).not.toHaveBeenCalled()
})
