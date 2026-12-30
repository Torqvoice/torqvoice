/**
 * The form for a new recurring invoice: what it starts with and what it sends.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock('@/features/billing/Actions/recurringInvoiceActions', () => ({
  createRecurringInvoice: vi.fn(),
  toggleRecurringInvoice: vi.fn(),
  deleteRecurringInvoice: vi.fn(),
  processRecurringInvoices: vi.fn(),
}))
// The vehicle picker is a popover with a search; a plain select picks the same.
vi.mock('@/components/ui/searchable-select', () => ({
  SearchableSelect: ({
    options,
    value,
    onValueChange,
  }: {
    options: { value: string; label: string }[]
    value: string
    onValueChange: (value: string) => void
  }) => (
    <select
      aria-label="vehicle"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      <option value="" />
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}))

import { createRecurringInvoice } from '@/features/billing/Actions/recurringInvoiceActions'
import RecurringInvoicesClient from '@/features/billing/Components/RecurringInvoicesClient'

const VEHICLES = [
  {
    id: 'veh-1',
    make: 'Volvo',
    model: 'V70',
    year: 2014,
    customer: { id: 'c-1', name: 'Kari', taxExempt: false },
  },
  {
    id: 'veh-2',
    make: 'Ford',
    model: 'Transit',
    year: 2020,
    customer: { id: 'c-2', name: 'The county', taxExempt: true },
  },
]

function openForm(props: { defaultTaxRate?: number; taxInclusive?: boolean } = {}) {
  render(
    <RecurringInvoicesClient invoices={[]} vehicles={VEHICLES} currencyCode="USD" {...props} />
  )
  fireEvent.click(screen.getByRole('button', { name: 'New Recurring Invoice' }))
  return within(screen.getByRole('dialog'))
}

const fill = (form: ReturnType<typeof openForm>, vehicleId = 'veh-1') => {
  fireEvent.change(form.getByPlaceholderText('e.g. Monthly Oil Change'), {
    target: { value: 'Storage' },
  })
  fireEvent.change(form.getByLabelText('vehicle'), { target: { value: vehicleId } })
}

const sent = () => vi.mocked(createRecurringInvoice).mock.calls[0][0]

beforeEach(() => {
  vi.mocked(createRecurringInvoice).mockReset()
  vi.mocked(createRecurringInvoice).mockResolvedValue({ success: true } as never)
})

describe('the tax on a new recurring invoice', () => {
  it("starts at the workshop's own rate, as a new job does", async () => {
    const form = openForm({ defaultTaxRate: 25 })
    expect(form.getByLabelText('Tax Rate (%)')).toHaveValue(25)

    fill(form)
    fireEvent.click(form.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(createRecurringInvoice).toHaveBeenCalled())
    expect(sent()).toMatchObject({ taxRate: 25 })
  })

  it('leaves it to the server whether prices include tax, and says so when they do', async () => {
    const form = openForm({ defaultTaxRate: 25, taxInclusive: true })
    expect(form.getByText(/entered with tax included/)).toBeInTheDocument()

    fill(form)
    fireEvent.click(form.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(createRecurringInvoice).toHaveBeenCalled())
    // Named at all, even as undefined, it stands in place of the workshop's setting.
    expect(sent()).not.toHaveProperty('taxInclusive')
  })

  it('is none for a tax exempt customer, and the form says why', async () => {
    const form = openForm({ defaultTaxRate: 25 })
    fill(form, 'veh-2')

    expect(form.getByLabelText('Tax Rate (%)')).toHaveValue(0)
    expect(form.getByText('Tax exempt')).toBeInTheDocument()

    fireEvent.click(form.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(createRecurringInvoice).toHaveBeenCalled())
    expect(sent()).toMatchObject({ taxRate: 0 })
  })
})
