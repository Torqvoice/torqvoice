/**
 * Choosing another owner for a vehicle that has jobs says, before saving, that
 * the earlier jobs and invoices stay with the owner it had. Nothing is said
 * while the owner is the same, or for a vehicle nothing was done to.
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/vehicles',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: vi.fn() }) }))
vi.mock('@/features/vehicles/Actions/vehicleActions', () => ({
  createVehicle: vi.fn(),
  updateVehicle: vi.fn(),
}))
vi.mock('@/features/vehicles/Actions/findVehiclesWithPlate', () => ({
  findVehiclesWithPlate: vi.fn(),
}))
vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), loading: vi.fn(), warning: vi.fn() },
}))
vi.mock('@/features/customers/Actions/customerActions', () => ({
  createCustomer: vi.fn(),
  findOwnerCandidates: vi.fn(async () => ({ success: true, data: [] })),
  getCustomerOption: vi.fn(async () => ({ success: true, data: null })),
  searchCustomers: vi.fn(async () => ({
    success: true,
    data: [{ id: 'cust-new', name: 'Nora Buyer' }],
  })),
}))
vi.mock('@/features/vehicles/Actions/aiAnalyzeVehicleDocument', () => ({
  aiAnalyzeVehicleDocument: vi.fn(),
  getVehicleScanAvailability: vi.fn(async () => ({ success: true, data: false })),
}))
vi.mock('@/features/integrations/Actions/vehicleLookupActions', () => ({
  getVehicleLookupAvailability: vi.fn(async () => ({ success: true, data: {} })),
  lookupVehicle: vi.fn(),
}))
vi.mock('@/features/vehicles/Actions/photoHandoffActions', () => ({
  countPhotosSince: vi.fn(),
  createPhotoHandoffLink: vi.fn(),
  createVehiclePhotoHandoffLink: vi.fn(),
  getVehiclePhotoUrl: vi.fn(),
}))
vi.mock('@/features/inspections/Actions/attachmentActions', () => ({
  countInspectionMedia: vi.fn(),
  createInspectionHandoffLink: vi.fn(),
}))

import { ConfirmProvider } from '@/components/confirm-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { VehicleForm } from '@/features/vehicles/Components/VehicleForm'

// The list of customers measures itself, which jsdom does not do.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)
Element.prototype.scrollIntoView = vi.fn()

const LINE = 'Earlier jobs and invoices stay with Ola Seller.'

const renderForm = (jobs: number) =>
  render(
    <ConfirmProvider>
      <TooltipProvider>
        <VehicleForm
          open
          onOpenChange={vi.fn()}
          distanceUnit="km"
          vehicle={{
            id: 'veh-1',
            make: 'Volvo',
            model: 'V70',
            year: 2015,
            vin: null,
            licensePlate: 'ZZ 20002',
            color: null,
            mileage: 120000,
            fuelType: 'diesel',
            transmission: 'automatic',
            engineSize: null,
            imageUrl: null,
            customerId: 'cust-old',
            customer: { id: 'cust-old', name: 'Ola Seller' } as never,
            inspectionStatus: null,
            _count: { serviceRecords: jobs },
          }}
        />
      </TooltipProvider>
    </ConfirmProvider>
  )

async function chooseOwner(name: string) {
  const box = screen.getByText('Ola Seller').closest('button')
  if (!box) throw new Error('no owner box')
  fireEvent.click(box)
  const option = (await screen.findAllByText(name)).find((el) => el.closest('[role="option"]'))
  if (!option) throw new Error(`no ${name} in the list`)
  fireEvent.click(option)
}

describe('changing the owner on the vehicle form', () => {
  it('says that the earlier jobs stay with the owner it had', async () => {
    renderForm(3)
    expect(screen.queryByText(LINE)).toBeNull()
    await chooseOwner('Nora Buyer')
    expect(await screen.findByText(LINE)).toBeTruthy()
  })

  it('says it when the owner is taken off too', async () => {
    renderForm(1)
    await chooseOwner('No customer')
    expect(await screen.findByText(LINE)).toBeTruthy()
  })

  it('says nothing for a vehicle without jobs', async () => {
    renderForm(0)
    await chooseOwner('Nora Buyer')
    expect(await screen.findByText('Nora Buyer')).toBeTruthy()
    expect(screen.queryByText(LINE)).toBeNull()
  })
})
