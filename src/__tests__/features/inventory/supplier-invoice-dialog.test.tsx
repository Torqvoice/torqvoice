/**
 * The review of a scanned supplier invoice: what is ticked to begin with, what
 * the person is warned about, and that only what is on screen is added.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const invoicePages = vi.hoisted(() => vi.fn())
const receiveSupplierInvoice = vi.hoisted(() => vi.fn())
const handleGated = vi.hoisted(() => vi.fn())
vi.mock('@/features/inventory/Lib/invoicePages', () => ({
  invoicePages,
  TooManyPagesError: class extends Error {},
}))
vi.mock('@/features/inventory/Actions/receiveSupplierInvoice', () => ({ receiveSupplierInvoice }))
vi.mock('@/features/inventory/Actions/inventoryActions', () => ({
  getInventoryPartsList: vi.fn(async () => ({ success: true, data: [] })),
}))
vi.mock('@/components/upgrade-gate', () => ({ handleGated }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { SupplierInvoiceDialog } from '@/features/inventory/Components/SupplierInvoiceDialog'

// The part picker measures itself; jsdom has nothing to measure with.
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

const LINE = {
  partNumber: 'OF-1001',
  barcode: '',
  name: 'Oil filter',
  quantity: 2,
  unit: '',
  netUnitCost: 50,
  charge: false,
  needsCheck: false,
  returned: false,
  stock: null,
}
const INVOICE = {
  supplier: 'Parts Co',
  invoiceNumber: '4711',
  currency: 'USD',
  creditNote: false,
  netTotal: 100,
  totalsMatch: true,
  incomplete: false,
  lines: [LINE],
}

const onAddToJob = vi.fn()
const onReceived = vi.fn()
const onOpenChange = vi.fn()

function answerWith(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status }))
  )
}

async function readInvoice(
  target: 'job' | 'stock',
  invoice: Record<string, unknown> = {},
  received: unknown = null
) {
  if (invoice) answerWith(200, { invoice: { ...INVOICE, ...invoice }, received })
  await pressRead(target)
  await screen.findAllByTestId('invoice-line')
}

async function pressRead(target: 'job' | 'stock') {
  render(
    <SupplierInvoiceDialog
      open
      onOpenChange={onOpenChange}
      target={target}
      currencyCode="USD"
      availability={{ available: true, reason: null, canEditSettings: true }}
      onAddToJob={onAddToJob}
      onReceived={onReceived}
    />
  )
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File(['x'], 'invoice.pdf')] } })
  expect(await screen.findByText('invoice.pdf')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Read invoice' }))
}

beforeEach(() => {
  vi.clearAllMocks()
  handleGated.mockReturnValue(false)
  invoicePages.mockResolvedValue({ pages: [new Blob(['x'])], text: '' })
})

describe('for a job', () => {
  it('adds the ticked lines as they were corrected', async () => {
    await readInvoice('job', {
      lines: [LINE, { ...LINE, name: 'Air filter' }, { ...LINE, name: 'Freight', charge: true }],
    })
    const [first, second, freight] = screen.getAllByTestId('invoice-line')
    expect(within(freight).getByRole('checkbox')).not.toBeChecked()

    fireEvent.change(within(first).getByLabelText('Net cost'), { target: { value: '45.5' } })
    fireEvent.click(within(second).getByRole('checkbox'))
    expect(screen.getByTestId('invoice-lines-total')).toHaveTextContent('1 line, $91.00 net')
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 part' }))

    expect(onAddToJob).toHaveBeenCalledWith([
      expect.objectContaining({ name: 'Oil filter', quantity: 2, netUnitCost: 45.5 }),
    ])
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('adds them once for a double click', async () => {
    await readInvoice('job')
    const add = screen.getByRole('button', { name: 'Add 1 part' })
    fireEvent.click(add)
    fireEvent.click(add)
    expect(onAddToJob).toHaveBeenCalledTimes(1)
  })

  it('does not add a line with an emptied figure', async () => {
    await readInvoice('job')
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '' } })
    expect(screen.getByRole('button', { name: 'Add 1 part' })).toBeDisabled()
  })

  it('warns about another currency, a wrong total and an unsure line', async () => {
    await readInvoice('job', {
      currency: 'EUR',
      totalsMatch: false,
      lines: [{ ...LINE, needsCheck: true }],
    })
    expect(screen.getByText(/This invoice is in EUR/)).toBeInTheDocument()
    expect(screen.getByText(/don't come to the net total of 100,00\s€/)).toBeInTheDocument()
    expect(screen.getByText(/figures on this line don't add up/)).toBeInTheDocument()
  })

  it('cannot add a credit note', async () => {
    await readInvoice('job', { creditNote: true })
    expect(screen.getByText(/This is a credit note/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Add 0 parts' })).toBeDisabled()
  })
})

describe('into stock', () => {
  it('receives the lines and closes', async () => {
    receiveSupplierInvoice.mockResolvedValue({
      success: true,
      data: { status: 'received', restocked: 1, created: 0, supplier: '', number: '' },
    })
    await readInvoice('stock', {
      lines: [
        {
          ...LINE,
          stock: { id: 'p1', name: 'Filter', category: null, unit: null, trackStock: true },
        },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Put 1 line in stock' }))
    await waitFor(() => expect(onReceived).toHaveBeenCalled())
    expect(receiveSupplierInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        supplier: 'Parts Co',
        invoiceNumber: '4711',
        again: false,
        lines: [expect.objectContaining({ inventoryPartId: 'p1', quantity: 2, unitCost: 50 })],
      })
    )
  })

  it('leaves out a part whose stock is not counted until another one is picked', async () => {
    const stock = { id: 'p1', name: 'Shop supplies', category: null, unit: null, trackStock: false }
    await readInvoice('stock', { lines: [{ ...LINE, stock }] })
    expect(screen.getByRole('checkbox')).toBeDisabled()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(screen.getByText(/You don't count stock for this part/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('combobox', { name: 'In stock as' }))
    fireEvent.click(await screen.findByRole('option', { name: 'New part' }))
    expect(screen.getByRole('checkbox')).toBeChecked()
    expect(screen.queryByText(/You don't count stock for this part/)).not.toBeInTheDocument()
  })

  it('stops at an invoice received before, until it is received again on purpose', async () => {
    receiveSupplierInvoice.mockResolvedValueOnce({
      success: true,
      data: { status: 'receivedBefore', note: '4711 · Parts Co', at: '2026-01-05T10:00:00Z' },
    })
    await readInvoice('stock')
    fireEvent.click(screen.getByRole('button', { name: 'Put 1 line in stock' }))
    expect(await screen.findByText(/4711 · Parts Co was put in stock on/)).toBeInTheDocument()
    expect(onReceived).not.toHaveBeenCalled()

    receiveSupplierInvoice.mockResolvedValueOnce({
      success: true,
      data: { status: 'received', restocked: 0, created: 1, supplier: '', number: '' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Receive again' }))
    await waitFor(() => expect(onReceived).toHaveBeenCalled())
    expect(receiveSupplierInvoice.mock.lastCall?.[0]).toMatchObject({ again: true })
  })
})

describe('when it cannot be read', () => {
  it('says what to do about a blurred photo', async () => {
    answerWith(422, { code: 'unreadable', error: 'x' })
    await pressRead('job')
    expect(await screen.findByRole('alert')).toHaveTextContent(/Try a sharper photo/)
    expect(screen.getByRole('button', { name: 'Read invoice' })).toBeEnabled()
  })

  it('hands a plan limit to the upgrade dialog', async () => {
    handleGated.mockReturnValue(true)
    answerWith(403, { code: 'gated', error: 'x', gated: { feature: 'ai', limit: 10 } })
    await pressRead('job')
    await waitFor(() =>
      expect(handleGated).toHaveBeenCalledWith(
        expect.objectContaining({ gated: { feature: 'ai', limit: 10 } })
      )
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
