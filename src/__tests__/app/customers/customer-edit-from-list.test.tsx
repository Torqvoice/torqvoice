/**
 * The customer list keeps one form and opens it for one customer after
 * another. "Tax exempt", "No reminders" and the invoice design were read only
 * the first time, so changing a tax exempt customer's notes switched the
 * exemption off, and the next new customer could start with it on.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'

const router = { push: vi.fn(), refresh: vi.fn() }
const searchParams = new URLSearchParams()
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/customers',
  useSearchParams: () => searchParams,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
vi.mock('@/features/customers/Actions/customerActions', () => ({
  backfillCustomerNumbers: vi.fn(),
  deleteCustomer: vi.fn(),
  deleteCustomers: vi.fn(),
  createCustomer: vi.fn(async () => ({ success: true, data: { id: 'c9', name: 'New' } })),
  updateCustomer: vi.fn(async () => ({ success: true, data: {} })),
}))
vi.mock('@/features/customers/Actions/findCustomerDuplicates', () => ({
  findCustomerDuplicates: vi.fn(async () => ({
    success: true,
    data: { email: [], phone: [], name: [] },
  })),
}))
vi.mock('@/features/customers/Actions/getCustomerRows', () => ({ getCustomerRows: vi.fn() }))
vi.mock('@/features/invoice-designer/Actions/documentDesignActions', () => ({
  listDesignOptions: vi.fn(async () => ({
    success: true,
    data: [{ id: 'design-1', name: 'Fleet paper' }],
  })),
}))
vi.mock('@/features/vehicles/Actions/vehicleActions', () => ({ createVehicle: vi.fn() }))
vi.mock('@/features/vehicles/Components/ScanDocumentButton', () => ({
  ScanDocumentButton: () => null,
}))
vi.mock('@/features/import/Components/ImportWizard', () => ({ ImportWizard: () => null }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { CustomersClient } from '@/app/(authenticated)/customers/customers-client'
import { createCustomer, updateCustomer } from '@/features/customers/Actions/customerActions'

const PLAIN = {
  id: 'c1',
  customerNumber: '1001',
  name: 'Ada Berg',
  email: null,
  phone: null,
  address: null,
  company: null,
  taxId: null,
  taxExempt: false,
  reminderOptOut: false,
  laborRate: null,
  invoiceDesignId: null,
  notes: null,
  _count: { vehicles: 1 },
}
const EXEMPT = {
  ...PLAIN,
  id: 'c2',
  customerNumber: '1002',
  name: 'Embassy Motors',
  taxExempt: true,
  reminderOptOut: true,
  laborRate: 95.5,
  invoiceDesignId: 'design-1',
}

function renderList() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConfirmProvider>
        <TooltipProvider>
          <CustomersClient
            data={{ rows: [PLAIN, EXEMPT], nextCursor: null, total: 2, renderId: 'render-1' }}
            search=""
            sortBy="name"
            sortOrder="asc"
          />
        </TooltipProvider>
      </ConfirmProvider>
    </QueryClientProvider>
  )
}

/** The switches in the order the form shows them: tax exempt, then no reminders. */
const switches = () => within(screen.getByRole('dialog')).getAllByRole('switch')

async function openEdit(row: number) {
  fireEvent.keyDown(screen.getAllByRole('button', { name: 'Open menu' })[row], { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
  await screen.findByRole('dialog', { name: 'Edit Customer' })
}

async function saveForm() {
  const form = screen.getByRole('dialog').querySelector('form') as HTMLFormElement
  await act(async () => {
    fireEvent.submit(form)
  })
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
}

beforeEach(() => {
  vi.clearAllMocks()
  // The switches measure themselves; jsdom has nothing to measure with.
  const nothing = () => undefined
  globalThis.ResizeObserver = class {
    observe = nothing
    unobserve = nothing
    disconnect = nothing
  }
})

describe('editing customers from the list', () => {
  it('keeps tax exempt, no reminders and the design when only the notes change', async () => {
    renderList()
    await openEdit(1)
    expect(switches()[0]).toBeChecked()
    expect(switches()[1]).toBeChecked()

    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Call before noon' } })
    await saveForm()

    expect(updateCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'c2',
        notes: 'Call before noon',
        taxExempt: true,
        reminderOptOut: true,
        laborRate: 95.5,
        invoiceDesignId: 'design-1',
      })
    )
  })

  it('does not carry them over to the next customer opened', async () => {
    renderList()
    await openEdit(1)
    await saveForm()
    await openEdit(0)
    expect(switches()[0]).not.toBeChecked()
    expect(switches()[1]).not.toBeChecked()
    await saveForm()

    expect(updateCustomer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'c1',
        taxExempt: false,
        reminderOptOut: false,
        laborRate: null,
        invoiceDesignId: null,
      })
    )
  })

  it('saves an hourly rate typed for a customer, and clears one emptied', async () => {
    renderList()
    const rate = () => screen.getByLabelText(/^Labor rate/)
    await openEdit(0)
    expect(rate()).toHaveValue(null)
    fireEvent.change(rate(), { target: { value: '80' } })
    await saveForm()
    expect(updateCustomer).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'c1', laborRate: 80 })
    )

    await openEdit(1)
    expect(rate()).toHaveValue(95.5)
    fireEvent.change(rate(), { target: { value: '' } })
    await saveForm()
    expect(updateCustomer).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'c2', laborRate: null })
    )
  })

  it('starts the next new customer with both off after one saved with both on', async () => {
    renderList()
    for (const [name, exempt] of [
      ['Tax Free Fleet', true],
      ['Walk In', false],
    ] as const) {
      fireEvent.click(screen.getAllByRole('button', { name: 'Add Customer' })[0])
      await screen.findByRole('dialog', { name: 'Add New Customer' })
      expect(switches()[0]).not.toBeChecked()
      expect(switches()[1]).not.toBeChecked()
      if (exempt) for (const box of switches()) fireEvent.click(box)
      fireEvent.change(screen.getByLabelText('Name *'), { target: { value: name } })
      await saveForm()
      expect(createCustomer).toHaveBeenLastCalledWith(
        expect.objectContaining({ name, taxExempt: exempt, reminderOptOut: exempt })
      )
    }
  })
})
