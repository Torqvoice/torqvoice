/**
 * The phone's bottom bar names the vehicle list the way the sidebar does.
 *
 * A marine workshop services vessels, and the sidebar already says so. The
 * bottom bar is the same link on a phone, and it said "Vehicles" to every
 * workshop until it followed the service type too.
 */

import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { ServiceTypeProvider } from '@/components/service-type-context'
import { ViewerRightsProvider } from '@/components/viewer-rights-context'

vi.mock('next/navigation', () => ({
  usePathname: () => '/work-orders',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
// Stands in for the camera: pressing it is a barcode read.
vi.mock('@/components/barcode-scanner-dialog', () => ({
  BarcodeScannerDialog: ({ onScan }: { onScan: (barcode: string) => void }) => (
    <button type="button" onClick={() => onScan('4711')}>
      Read barcode
    </button>
  ),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/features/inventory/Components/InventoryPartForm', () => ({
  InventoryPartForm: () => null,
}))
vi.mock('@/features/inventory/Actions/lookupPartByBarcode', () => ({
  lookupPartByBarcode: vi.fn(),
}))
vi.mock('@/features/inventory/Actions/inventoryActions', () => ({
  adjustInventoryStock: vi.fn(),
  getInventoryPart: vi.fn(),
}))

const { lookupPartByBarcode } = await import('@/features/inventory/Actions/lookupPartByBarcode')
const { adjustInventoryStock } = await import('@/features/inventory/Actions/inventoryActions')
const { MobileBottomNav } = await import('@/components/mobile-bottom-nav')

function renderNav(serviceType?: string) {
  return render(
    <ServiceTypeProvider serviceType={serviceType}>
      <MobileBottomNav />
    </ServiceTypeProvider>
  )
}

describe('MobileBottomNav', () => {
  it('shows Vehicles with a car to an automotive workshop', () => {
    renderNav('automotive')
    const link = screen.getByRole('link', { name: 'Vehicles' })
    expect(link).toHaveAttribute('href', '/vehicles')
    expect(link.querySelector('.lucide-car')).not.toBeNull()
    expect(screen.queryByRole('link', { name: 'Vessels' })).toBeNull()
  })

  it('treats a workshop with no service type stored as automotive', () => {
    renderNav(undefined)
    expect(screen.getByRole('link', { name: 'Vehicles' })).toBeInTheDocument()
  })

  it('shows Vessels with a ship to a marine workshop, on the same list', () => {
    renderNav('marine')
    const link = screen.getByRole('link', { name: 'Vessels' })
    expect(link).toHaveAttribute('href', '/vehicles')
    expect(link.querySelector('.lucide-ship')).not.toBeNull()
    expect(screen.queryByRole('link', { name: 'Vehicles' })).toBeNull()
  })

  // The floating support button is not drawn on a phone, and Settings >
  // Support is closed to a role without settings access.
  it('opens the support form from More when support is on', async () => {
    const opened = vi.fn()
    window.addEventListener('torqvoice:support:open', opened)
    render(
      <ServiceTypeProvider serviceType="automotive">
        <MobileBottomNav supportEnabled />
      </ServiceTypeProvider>
    )

    act(() => screen.getByRole('button', { name: 'More' }).click())
    const contact = await screen.findByRole('button', { name: 'Contact support' })
    await act(async () => {
      contact.click()
      await new Promise((resolve) => setTimeout(resolve, 300))
    })

    expect(opened).toHaveBeenCalled()
    window.removeEventListener('torqvoice:support:open', opened)
  })

  it('has no support entry in More when support is off', async () => {
    renderNav('automotive')

    act(() => screen.getByRole('button', { name: 'More' }).click())
    await screen.findByRole('link', { name: 'Settings' })

    expect(screen.queryByRole('button', { name: 'Contact support' })).toBeNull()
  })

  it('says why when stock scanned on the phone could not be added', async () => {
    vi.mocked(lookupPartByBarcode).mockResolvedValue({
      success: true,
      data: { id: 'p1', name: 'Oil filter', quantity: 2, trackStock: true },
    } as never)
    vi.mocked(adjustInventoryStock).mockResolvedValue({ success: false, error: 'Part not found' })
    renderNav('automotive')

    act(() => screen.getByRole('button', { name: 'Read barcode' }).click())
    const add = await screen.findByRole('button', { name: 'Add to Stock (+1)' })
    await act(async () => add.click())

    expect(toast.error).toHaveBeenCalledWith('Part not found')
  })

  // A mechanic whose role stops at jobs was offered every page, and each one
  // answered "Insufficient permissions".
  it('lists only the pages the role may open', async () => {
    render(
      <ServiceTypeProvider serviceType="automotive">
        <MobileBottomNav visibleSubjects={['work_orders', 'vehicles']} isTechnician />
      </ServiceTypeProvider>
    )

    expect(screen.getByRole('link', { name: 'Work Orders' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Customers' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Inventory' })).toBeNull()

    act(() => screen.getByRole('button', { name: 'More' }).click())
    expect(await screen.findByRole('link', { name: 'Calendar' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/')
    for (const name of ['Billing', 'Quotes', 'Reports', 'Audit Log', 'Messages']) {
      expect(screen.queryByRole('link', { name })).toBeNull()
    }
    expect(screen.queryByRole('button', { name: 'Scan Parts' })).toBeNull()
  })

  it('keeps to looking for somebody who may only look, with their own account', async () => {
    render(
      <ServiceTypeProvider serviceType="automotive">
        <ViewerRightsProvider granted={[{ action: 'read', subject: 'inventory' }]}>
          <MobileBottomNav visibleSubjects={['inventory']} />
        </ViewerRightsProvider>
      </ServiceTypeProvider>
    )

    act(() => screen.getByRole('button', { name: 'More' }).click())
    expect(await screen.findByRole('link', { name: 'Account' })).toHaveAttribute(
      'href',
      '/settings/account'
    )
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Scan Parts' })).toBeNull()
    // No heading over an empty list.
    expect(screen.queryByText('Business')).toBeNull()
  })

  it('has the dashboard and the messages in More, as the computer menu does', async () => {
    renderNav('automotive')

    act(() => screen.getByRole('button', { name: 'More' }).click())

    expect(await screen.findByRole('link', { name: 'Dashboard' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Messages' })).toBeInTheDocument()
  })
})
