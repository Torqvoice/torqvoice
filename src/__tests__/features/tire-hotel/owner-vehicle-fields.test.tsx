/**
 * Whose tires these are: a car with nobody on file stays on screen when the
 * customer is picked for it, because the tires are saved on that car. The car
 * list is searched, so one of thousands is found as well.
 */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The searching pickers measure and scroll their list, which jsdom cannot do.
const noop = () => undefined
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = noop
    unobserve = noop
    disconnect = noop
  }
)
Element.prototype.scrollIntoView = noop

const mocks = vi.hoisted(() => ({ searchVehicles: vi.fn(), searchCustomers: vi.fn() }))
vi.mock('@/features/vehicles/Actions/vehicleActions', () => ({
  searchVehicles: mocks.searchVehicles,
}))
vi.mock('@/features/customers/Actions/customerActions', () => ({
  searchCustomers: mocks.searchCustomers,
}))

import { OwnerVehicleFields } from '@/features/tire-hotel/Components/OwnerVehicleFields'

const golf = {
  id: 'v-golf',
  make: 'Volkswagen',
  model: 'Golf',
  year: 2018,
  licensePlate: 'ZZ18 GLF',
  customerId: null,
  customer: null,
}
const jane = { id: 'c-jane', name: 'Jane Sample', company: null }

const saved = vi.fn()
function Form() {
  const [customerId, setCustomerId] = useState('')
  const [vehicleId, setVehicleId] = useState('')
  return (
    <>
      <OwnerVehicleFields
        idPrefix="checkIn"
        customerId={customerId}
        onCustomerChange={setCustomerId}
        vehicleId={vehicleId}
        onVehicleChange={setVehicleId}
      />
      <button type="button" onClick={() => saved({ customerId, vehicleId })}>
        save
      </button>
    </>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  // Jane has no cars of her own.
  mocks.searchVehicles.mockImplementation(async (_q, _l, _o, customerId) => ({
    success: true,
    data: customerId ? [] : [golf],
  }))
  mocks.searchCustomers.mockResolvedValue({ success: true, data: [jane] })
})

describe('the customer and the car of a tire set', () => {
  it('keeps the chosen car in view when its customer is named', async () => {
    const user = userEvent.setup()
    render(<Form />)

    await user.click(screen.getByLabelText('Vehicle'))
    await user.click(await screen.findByText(/ZZ18 GLF/))
    await user.click(screen.getByText('Select customer'))
    await user.click(await screen.findByText('Jane Sample'))

    expect(screen.getByLabelText('Vehicle')).toHaveTextContent('ZZ18 GLF')
    expect(screen.queryByText(/This customer has no vehicles yet/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'save' }))
    expect(saved).toHaveBeenCalledWith({ customerId: 'c-jane', vehicleId: 'v-golf' })
  }, 30_000)

  it('searches every car in the workshop by what is typed', async () => {
    const user = userEvent.setup()
    render(<Form />)

    await user.click(screen.getByLabelText('Vehicle'))
    await user.type(screen.getByPlaceholderText('Select vehicle'), 'zz18')

    await waitFor(
      () =>
        expect(mocks.searchVehicles).toHaveBeenCalledWith('zz18', expect.any(Number), 0, undefined),
      { timeout: 10_000 }
    )
  }, 30_000)
})
