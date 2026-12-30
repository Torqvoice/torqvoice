/**
 * Picking a vehicle on a work order. The page saves by itself, so on a counter
 * sale the customer was swapped for the car's owner within seconds, with only
 * "The work order moves to this vehicle when you save" to say so. It is asked
 * now, naming both customers, before anything is changed.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'

type Picked = {
  id: string
  make: string
  model: string
  year: number
  licensePlate: string | null
  customerId: string | null
  customer: { id: string; name: string } | null
}
const picker = vi.hoisted(() => ({ next: null as unknown }))
vi.mock('@/features/quotes/Components/VehicleCombobox', () => ({
  VehicleCombobox: ({ onChange }: { onChange: (id: string, v: Picked) => void }) => (
    <button
      type="button"
      onClick={() => onChange((picker.next as Picked).id, picker.next as Picked)}
    >
      pick
    </button>
  ),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import { JobFactsCard } from '@/features/vehicles/Components/service-page/modern/JobFactsCard'

type Props = React.ComponentProps<typeof JobFactsCard>
const ALEX = { id: 'c-alex', name: 'Alex Carter' }
const SAM = { id: 'c-sam', name: 'Sam Reed' }
const car = (id: string, customer: { id: string; name: string } | null): Picked => ({
  id,
  make: 'Volvo',
  model: 'V70',
  year: 2019,
  licensePlate: null,
  customerId: customer?.id ?? null,
  customer,
})

/** A counter sale to Alex, or a job on the given car. */
async function pick(next: Picked, saved: Picked | null = null) {
  picker.next = next
  const setSelectedVehicleId = vi.fn()
  render(
    <ConfirmProvider>
      <JobFactsCard
        record={
          {
            id: 'job-1',
            vehicle: saved,
            customer: saved ? null : ALEX,
          } as unknown as Props['record']
        }
        currencyCode="EUR"
        initialData={{ id: 'job-1', mileage: null, lastReading: null } as Props['initialData']}
        vehicleName=""
        selectedVehicleId={saved?.id ?? null}
        setSelectedVehicleId={setSelectedVehicleId}
        techName=""
      />
    </ConfirmProvider>
  )
  if (saved) fireEvent.click(screen.getByRole('button', { name: 'Change vehicle' }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'pick' }))
  })
  return setSelectedVehicleId
}

const answer = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })

describe('picking a vehicle on a work order', () => {
  it("asks before a sale goes to the car's owner, and leaves it alone on no", async () => {
    const moved = await pick(car('v2', SAM))

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Move this job to 2019 Volvo V70?')
    expect(screen.getByRole('alertdialog')).toHaveTextContent('from Alex Carter to Sam Reed')
    await answer('Cancel')
    expect(moved).not.toHaveBeenCalled()
  })

  it('moves the job on yes', async () => {
    const moved = await pick(car('v2', SAM))

    await answer('Move job')
    expect(moved).toHaveBeenCalledWith('v2')
  })

  it('says the customer is taken off when the car has none', async () => {
    await pick(car('v2', null))

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Alex Carter is taken off this job')
  })

  it("does not ask when the sale's own customer owns the car", async () => {
    const moved = await pick(car('v2', ALEX))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(moved).toHaveBeenCalledWith('v2')
  })

  it('asks on a job that already has a vehicle, whoever owns the other one', async () => {
    const moved = await pick(car('v2', SAM), car('v1', SAM))

    expect(screen.getByRole('alertdialog')).toHaveTextContent('The invoice moves with it.')
    expect(moved).not.toHaveBeenCalled()
  })
})
