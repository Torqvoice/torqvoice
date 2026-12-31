/**
 * The recurring invoices page: what the form for a new one starts with and
 * sends, and what a click on Delete does.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
const confirm = vi.hoisted(() => vi.fn())
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => confirm }))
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

import { toast } from 'sonner'
import {
  createRecurringInvoice,
  deleteRecurringInvoice,
} from '@/features/billing/Actions/recurringInvoiceActions'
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
  vi.mocked(toast.error).mockReset()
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

describe('the lines of a new recurring invoice', () => {
  const type = (field: HTMLElement, ...values: string[]) => {
    for (const value of values) fireEvent.change(field, { target: { value } })
  }
  /** The figures of the only line, in the order they stand on it. */
  const figures = (form: ReturnType<typeof openForm>) => form.getAllByRole('spinbutton').slice(2)

  it('takes a quantity of half a unit as it is typed', async () => {
    const form = openForm()
    fill(form)
    fireEvent.click(form.getByRole('button', { name: 'Add Part' }))
    type(form.getByRole('textbox', { name: 'Part name' }), 'Coolant')
    const [quantity, price] = figures(form)
    type(quantity, '0')
    expect(quantity).toHaveValue(0)
    type(quantity, '0.5')
    type(price, '20')

    fireEvent.click(form.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(createRecurringInvoice).toHaveBeenCalled())
    expect(sent().templateParts).toEqual([
      { name: 'Coolant', partNumber: undefined, quantity: 0.5, unitPrice: 20 },
    ])
  })

  it('asks for a description instead of leaving the work off the invoice', () => {
    const form = openForm()
    fill(form)
    fireEvent.click(form.getByRole('button', { name: 'Add Labor' }))
    const [hours, rate] = figures(form)
    type(hours, '2')
    type(rate, '900')

    expect(form.getByRole('textbox', { name: 'Description' })).toHaveAttribute(
      'aria-invalid',
      'true'
    )
    fireEvent.click(form.getByRole('button', { name: 'Create' }))
    expect(toast.error).toHaveBeenCalledWith(
      'Every labor line with hours or a rate needs a description.'
    )
    expect(createRecurringInvoice).not.toHaveBeenCalled()
  })
})

it('refuses an end date before the start date, which would never bill anything', () => {
  const form = openForm()
  fill(form)
  const endDate = form.getByText('End Date').parentElement?.querySelector('input')
  fireEvent.change(endDate as HTMLInputElement, { target: { value: '2020-01-01' } })
  fireEvent.blur(endDate as HTMLInputElement)

  fireEvent.click(form.getByRole('button', { name: 'Create' }))
  expect(toast.error).toHaveBeenCalledWith('The end date is before the start date.')
  expect(createRecurringInvoice).not.toHaveBeenCalled()
})

describe('deleting a recurring invoice', () => {
  const list = () =>
    render(
      <RecurringInvoicesClient
        currencyCode="USD"
        vehicles={VEHICLES}
        invoices={[
          {
            id: 'ri-1',
            title: 'Winter storage',
            description: null,
            frequency: 'monthly',
            nextRunDate: new Date('2026-12-01'),
            endDate: null,
            isActive: true,
            lastRunAt: null,
            runCount: 3,
            type: 'maintenance',
            cost: 500,
            taxRate: 0,
            taxInclusive: false,
            invoiceNotes: null,
            vehicleId: 'veh-1',
            vehicle: VEHICLES[0],
            templateParts: [],
            templateLabor: [],
          },
        ]}
      />
    )

  it('asks first, and keeps it when the answer is no', async () => {
    confirm.mockResolvedValue(false)
    list()
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0])

    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(
        expect.objectContaining({ description: expect.stringContaining('Winter storage') })
      )
    )
    expect(deleteRecurringInvoice).not.toHaveBeenCalled()
  })

  it('deletes it when the answer is yes', async () => {
    confirm.mockResolvedValue(true)
    vi.mocked(deleteRecurringInvoice).mockResolvedValue({ success: true } as never)
    list()
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0])

    await waitFor(() => expect(deleteRecurringInvoice).toHaveBeenCalledWith('ri-1'))
  })
})
