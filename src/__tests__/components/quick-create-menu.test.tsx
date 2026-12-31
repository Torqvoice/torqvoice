/**
 * The header's Quick Add menu books an appointment from any screen, for
 * whoever may book, beside starting a work order.
 */

import { act, fireEvent, render as renderBare, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
Element.prototype.hasPointerCapture = () => false
Element.prototype.releasePointerCapture = noop

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/features/vehicles/Actions/vehicleActions', () => ({
  searchVehicles: vi.fn(async () => ({ success: true, data: [] })),
  createVehicle: vi.fn(),
  updateVehicle: vi.fn(),
}))
vi.mock('@/features/vehicles/Actions/createDraftServiceRecord', () => ({
  createDraftCounterSale: vi.fn(),
}))
vi.mock('@/features/customers/Actions/customerActions', () => ({
  searchCustomers: vi.fn(async () => ({ success: true, data: [] })),
  createCustomer: vi.fn(),
  updateCustomer: vi.fn(),
  findOwnerCandidates: vi.fn(async () => ({ success: true, data: [] })),
  getCustomerOption: vi.fn(async () => ({ success: true, data: null })),
}))
vi.mock('@/features/inspections/Actions/inspectionActions', () => ({ createInspection: vi.fn() }))
vi.mock('@/features/inspections/Actions/templateActions', () => ({
  getTemplates: vi.fn(async () => ({ success: true, data: [] })),
}))
vi.mock('@/features/shortcuts/Actions/saveKeyboardShortcuts', () => ({
  saveKeyboardShortcuts: vi.fn(),
}))

import { BOOKING_EVENT, BookingAccessProvider } from '@/components/booking-launcher'
import { QuickCreateMenu } from '@/components/quick-create-menu'
import { ShortcutsProvider } from '@/features/shortcuts/Components/ShortcutsProvider'
import { ViewerRightsProvider } from '@/components/viewer-rights-context'
import { type GrantedRights, mayWith } from '@/lib/permissions'
import { PEOPLE, type Person } from '../helpers/roles'

// The forms ask before closing through the shared confirm dialog, so every
// render sits inside its provider, as the app's layout does.
const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

function renderMenu(canBook: boolean, prefs: unknown = null) {
  render(
    <ShortcutsProvider
      initialPrefs={prefs}
      commands={{ isAdminOrOwner: true }}
      plateLookupAvailable={false}
      bookingAvailable={canBook}
    >
      <BookingAccessProvider value={{ canBook, canAddCustomer: true }}>
        <QuickCreateMenu />
      </BookingAccessProvider>
    </ShortcutsProvider>
  )
}

function openMenu(canBook: boolean, prefs: unknown = null) {
  renderMenu(canBook, prefs)
  fireEvent.keyDown(screen.getByRole('button', { name: 'Quick Add' }), { key: 'Enter' })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('QuickCreateMenu', () => {
  it('opens a booking from "Appointment"', async () => {
    openMenu(true)
    const booked = vi.fn()
    document.addEventListener(BOOKING_EVENT, booked)
    fireEvent.click(await screen.findByRole('menuitem', { name: /Appointment/ }))
    document.removeEventListener(BOOKING_EVENT, booked)
    expect(booked).toHaveBeenCalledTimes(1)
    expect((booked.mock.calls[0][0] as CustomEvent).detail).toEqual({})
  })

  it('offers no appointment to someone who may not book', async () => {
    openMenu(false)
    expect(await screen.findByRole('menuitem', { name: /Work Order/ })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Appointment/ })).not.toBeInTheDocument()
  })

  it('shows Alt+L beside "Appointment", like the other rows show theirs', async () => {
    openMenu(true)
    const row = await screen.findByRole('menuitem', { name: /Appointment/ })
    expect(row).toHaveTextContent('AltL')
  })

  it('shows the key a person chose instead', async () => {
    openMenu(true, { overrides: { 'create.appointment': 'alt+z' } })
    const row = await screen.findByRole('menuitem', { name: /Appointment/ })
    expect(row).toHaveTextContent('AltZ')
  })

  it('opens a booking on Alt+L from anywhere, without opening the menu', () => {
    renderMenu(true)
    const booked = vi.fn()
    document.addEventListener(BOOKING_EVENT, booked)
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'l', altKey: true, bubbles: true, cancelable: true })
      )
    })
    document.removeEventListener(BOOKING_EVENT, booked)
    expect(booked).toHaveBeenCalledTimes(1)
  })

  it('does not book on Alt+L for someone who may not book', () => {
    renderMenu(false)
    const booked = vi.fn()
    document.addEventListener(BOOKING_EVENT, booked)
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'l', altKey: true, bubbles: true, cancelable: true })
      )
    })
    document.removeEventListener(BOOKING_EVENT, booked)
    expect(booked).not.toHaveBeenCalled()
  })
})

describe('Quick Add for each role', () => {
  /** What the menu offers this person, or null when there is no button at all. */
  async function offered(person: Person): Promise<string[] | null> {
    const { customRole, role } = PEOPLE[person]
    const granted: GrantedRights =
      role !== 'member' || customRole?.isAdmin
        ? undefined
        : ((customRole?.permissions as GrantedRights) ?? [])
    const canBook = mayWith(granted, 'create', 'services')
    render(
      <ShortcutsProvider
        initialPrefs={null}
        commands={{ isAdminOrOwner: granted === undefined, granted }}
        plateLookupAvailable={false}
        bookingAvailable={canBook}
      >
        <ViewerRightsProvider granted={granted}>
          <BookingAccessProvider value={{ canBook, canAddCustomer: true }}>
            <QuickCreateMenu />
          </BookingAccessProvider>
        </ViewerRightsProvider>
      </ShortcutsProvider>
    )
    const button = screen.queryByRole('button', { name: 'Quick Add' })
    if (!button) return null
    fireEvent.keyDown(button, { key: 'Enter' })
    return (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '')
  }

  it.each<Person>([
    'owner',
    'admin',
    'custom full access',
  ])('%s gets everything', async (person) => {
    const items = (await offered(person))?.join('|')
    for (const name of ['Work Order', 'Vehicle', 'Customer', 'Inspection', 'Add a person']) {
      expect(items).toContain(name)
    }
  })

  it('standard desk gets what the desk may add, and no inspection or person', async () => {
    const items = (await offered('standard desk'))?.join('|')
    for (const name of ['Work Order', 'Vehicle', 'Customer']) expect(items).toContain(name)
    for (const name of ['Inspection', 'Add a person']) expect(items).not.toContain(name)
  })

  it.each<Person>([
    'standard technician',
    'view-only',
    'no role',
  ])('%s may add nothing, so there is no button', async (person) => {
    expect(await offered(person)).toBeNull()
  })
})
