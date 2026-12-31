/**
 * What the vehicles list says when the inspection filter finds nothing. It
 * used to say "No vehicles yet" to a workshop with a full list of cars, which
 * reads as if they were gone.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/vehicles',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/infinite-list/use-infinite-rows', () => ({
  useInfiniteRows: ({ initial }: { initial: object }) => ({
    rows: [],
    total: 0,
    hasMore: false,
    firstPage: initial,
  }),
}))
vi.mock('@/hooks/use-remembered-sort', () => ({ useRememberedSort: vi.fn() }))
vi.mock('@/features/vehicles/Actions/getVehicleRows', () => ({ getVehicleRows: vi.fn() }))
vi.mock('@/features/vehicles/Actions/vehicleActions', () => ({ deleteVehicle: vi.fn() }))
vi.mock('@/features/vehicles/Actions/unarchiveVehicle', () => ({ unarchiveVehicle: vi.fn() }))
vi.mock('@/features/vehicles/Components/VehicleForm', () => ({ VehicleForm: () => null }))
vi.mock('@/features/vehicles/Components/ArchiveVehicleDialog', () => ({
  ArchiveVehicleDialog: () => null,
}))
vi.mock('@/features/import/Components/ImportWizard', () => ({ ImportWizard: () => null }))
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: vi.fn() }) }))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))

import { VehiclesClient } from '@/app/(authenticated)/vehicles/vehicles-client'

type Props = Parameters<typeof VehiclesClient>[0]

function show(props: Partial<Props>) {
  render(
    <VehiclesClient
      data={{ rows: [], total: 0, nextCursor: null } as unknown as Props['data']}
      search=""
      hasInspectionData
      {...props}
    />
  )
}

beforeEach(() => vi.clearAllMocks())

describe('an empty vehicles list', () => {
  it('says no inspection is overdue when that is what was asked', () => {
    show({ inspectionDue: 'overdue' })
    expect(screen.getByText('No vehicles have an overdue inspection.')).toBeInTheDocument()
    expect(screen.queryByText('No vehicles yet.')).toBeNull()
  })

  it('says none is due in the days ahead', () => {
    show({ inspectionDue: 30 })
    expect(screen.getByText('No inspections are due in this period.')).toBeInTheDocument()
    expect(screen.queryByText('No vehicles yet.')).toBeNull()
  })

  it('still welcomes a workshop that has no vehicles', () => {
    show({})
    expect(screen.getByText('No vehicles yet.')).toBeInTheDocument()
  })
})
