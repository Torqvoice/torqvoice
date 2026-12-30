/**
 * A list with nothing in it says why. The tab of a list is remembered for a
 * year, so a finished job looked for under "Active" was simply "not found",
 * and a car that was put away looked as if it had never been here.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)

const router = { push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }
let searchParams = new URLSearchParams()
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/list',
  useSearchParams: () => searchParams,
}))
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: vi.fn() }) }))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@/hooks/use-hardware-scanner', () => ({ useHardwareScanner: vi.fn() }))

// The first batch is all there is here; nothing more is asked for.
vi.mock('@/features/vehicles/Actions/getWorkOrderRows', () => ({ getWorkOrderRows: vi.fn() }))
vi.mock('@/features/vehicles/Actions/getVehicleRows', () => ({ getVehicleRows: vi.fn() }))
vi.mock('@/features/billing/Actions/getBillingRows', () => ({ getBillingRows: vi.fn() }))
vi.mock('@/features/tire-hotel/Actions/getTireSetRows', () => ({ getTireSetRows: vi.fn() }))
vi.mock('@/features/inventory/Actions/getInventoryRows', () => ({ getInventoryRows: vi.fn() }))
vi.mock('@/features/vehicles/Actions/serviceActions', () => ({ updateServiceStatus: vi.fn() }))
vi.mock('@/features/sms/Actions/smsActions', () => ({ getSmsTemplates: vi.fn() }))
vi.mock('@/features/vehicles/Actions/vehicleActions', () => ({ deleteVehicle: vi.fn() }))
vi.mock('@/features/vehicles/Actions/unarchiveVehicle', () => ({ unarchiveVehicle: vi.fn() }))
vi.mock('@/features/inventory/Actions/lookupPartByBarcode', () => ({
  lookupPartByBarcode: vi.fn(),
}))
vi.mock('@/features/inventory/Actions/inventoryActions', () => ({
  deleteInventoryPart: vi.fn(),
  deleteInventoryParts: vi.fn(),
}))
// What opens from the lists is not what is tested.
vi.mock('@/components/vehicle-picker-dialog', () => ({ VehiclePickerDialog: () => null }))
vi.mock('@/components/notify-customer-dialog', () => ({ NotifyCustomerDialog: () => null }))
vi.mock('@/features/vehicles/Components/VehicleForm', () => ({ VehicleForm: () => null }))
vi.mock('@/features/vehicles/Components/ArchiveVehicleDialog', () => ({
  ArchiveVehicleDialog: () => null,
}))
vi.mock('@/features/import/Components/ImportWizard', () => ({ ImportWizard: () => null }))
vi.mock('@/features/billing/Components/GenerateReportDialog', () => ({
  GenerateReportDialog: () => null,
}))
vi.mock('@/features/tire-hotel/Components/CheckInDialog', () => ({ CheckInDialog: () => null }))
vi.mock('@/components/barcode-scanner-dialog', () => ({ BarcodeScannerDialog: () => null }))
vi.mock('@/features/inventory/Components/BarcodeScanActionDialog', () => ({
  BarcodeScanActionDialog: () => null,
}))
vi.mock('@/features/inventory/Components/InventoryPartForm', () => ({
  InventoryPartForm: () => null,
}))
vi.mock('@/features/inventory/Components/ApplyMarkupDialog', () => ({
  ApplyMarkupDialog: () => null,
}))

import BillingClient from '@/app/(authenticated)/billing/billing-client'
import { InventoryClient } from '@/app/(authenticated)/inventory/inventory-client'
import { TireHotelClient } from '@/app/(authenticated)/tire-hotel/tire-hotel-client'
import { VehiclesClient } from '@/app/(authenticated)/vehicles/vehicles-client'
import { WorkOrdersClient } from '@/app/(authenticated)/work-orders/work-orders-client'

const nothing = { rows: [], nextCursor: null, total: 0, renderId: 'render-1' }

function show(list: ReactElement) {
  render(<QueryClientProvider client={new QueryClient()}>{list}</QueryClientProvider>)
}
/** The address the last click opened, as its parameters. */
const opened = () =>
  Object.fromEntries(new URL(router.push.mock.calls.at(-1)?.[0], 'http://x').searchParams)
// The lists draw their rows twice, as cards for a phone and as a table.
const first = (text: string | RegExp) => screen.getAllByText(text)[0]

beforeEach(() => {
  router.push.mockReset()
  searchParams = new URLSearchParams()
})

describe('work orders', () => {
  const list = (props: Partial<Parameters<typeof WorkOrdersClient>[0]>) =>
    show(
      <WorkOrdersClient
        data={nothing}
        search=""
        statusFilter="all"
        columns={[]}
        sortBy=""
        sortOrder="desc"
        {...props}
      />
    )

  it('says which tab was searched, and searches all of them', () => {
    searchParams = new URLSearchParams('status=active&search=golf&due=today')
    list({ statusFilter: 'active', dueFilter: 'today', search: 'golf' })
    expect(first('Nothing matches your search under "Active, Due today".')).toBeInTheDocument()
    fireEvent.click(first('Search all work orders'))
    expect(opened()).toEqual({ status: 'all', search: 'golf' })
  })

  it('offers the whole list when a tab is empty, not a first work order', () => {
    list({ statusFilter: 'completed' })
    expect(first('Nothing under "Completed".')).toBeInTheDocument()
    fireEvent.click(first('Show all work orders'))
    expect(opened()).toEqual({ status: 'all' })
  })

  it('keeps the plain words when nothing narrows the list', () => {
    list({ search: 'golf' })
    expect(first('No work orders found.')).toBeInTheDocument()
    expect(screen.queryByText(/all work orders/)).toBeNull()
  })
})

describe('billing', () => {
  it('names the tab and the switch that hide invoices, and clears both', () => {
    searchParams = new URLSearchParams('search=hansen&from=2026-01-01')
    show(
      <BillingClient
        data={nothing}
        search="hansen"
        statusFilter="unpaid"
        deliveryFilter=""
        completedOnly
        from="2026-01-01"
      />
    )
    expect(
      first('Nothing matches your search under "Unpaid, Completed only, Invoice date".')
    ).toBeInTheDocument()
    fireEvent.click(first('Search all invoices'))
    expect(opened()).toEqual({ search: 'hansen', status: 'all', completed: '0' })
  })
})

describe('vehicles', () => {
  it('says a car is archived, and opens the archive on the same search', () => {
    searchParams = new URLSearchParams('search=HU12345&due=30')
    show(<VehiclesClient data={{ ...nothing, archivedMatches: 1 }} search="HU12345" />)
    fireEvent.click(first('Found in archived vehicles: 1'))
    expect(opened()).toEqual({ search: 'HU12345', archived: 'true' })
  })

  it('says nothing about the archive when it has no such car', () => {
    show(<VehiclesClient data={{ ...nothing, archivedMatches: 0 }} search="HU12345" />)
    expect(first('No vehicles match your search.')).toBeInTheDocument()
    expect(screen.queryByText(/Found in archived/)).toBeNull()
  })
})

describe('tires', () => {
  const list = (props: { search?: string; statusFilter?: string }) =>
    show(
      <TireHotelClient
        data={nothing}
        locations={[{ id: 'shelf' }] as never}
        vehicles={[]}
        imperial={false}
        thresholds={{ summerReplace: 3, winterReplace: 4, warnMargin: 1 }}
        search=""
        statusFilter="all"
        totalFree={4}
        {...props}
      />
    )

  it('does not call the tire hotel empty when a search or a tab is', () => {
    list({ search: 'HU12345' })
    expect(first('No tire sets match.')).toBeInTheDocument()
    expect(screen.queryByText(/No tire sets yet/)).toBeNull()
  })

  it('does when there are none', () => {
    list({})
    expect(first(/No tire sets yet/)).toBeInTheDocument()
  })
})

describe('inventory', () => {
  const list = (search: string) =>
    show(
      <InventoryClient
        data={nothing}
        search={search}
        category=""
        categories={[]}
        lowStockOnly
        hasAnyReorderPoint
      />
    )

  it('does not say every part is fine when it is the search that found none', () => {
    list('wiper')
    expect(first('No parts match your search.')).toBeInTheDocument()
  })

  it('names the box on the part form when nothing is low', () => {
    list('')
    expect(first('No parts are at or below their Min Qty.')).toBeInTheDocument()
  })
})
