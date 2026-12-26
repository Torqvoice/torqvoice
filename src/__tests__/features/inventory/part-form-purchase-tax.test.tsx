/**
 * The purchase tax on an inventory part's cost.
 *
 * A workshop that cannot reclaim the tax its suppliers charge pays the net
 * price plus that tax. The part form saved a net price as the whole cost, so
 * the parts cost was too low and the profit too high. It now adds the tax as
 * a job line does, and never touches the cost of a part already in stock
 * unless somebody says to: the app cannot tell whether the tax is in it.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

class NoResize {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}
vi.stubGlobal('ResizeObserver', NoResize)

const createInventoryPart = vi.hoisted(() => vi.fn())
const updateInventoryPart = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock('@/components/glass-modal', () => ({
  useGlassModal: () => ({ open: vi.fn() }),
}))
vi.mock('@/hooks/use-native-camera', () => ({
  useNativeCamera: () => false,
}))
vi.mock('@/features/inventory/Actions/inventoryActions', () => ({
  createInventoryPart,
  updateInventoryPart,
  deleteOrphanedUploads: vi.fn(),
}))
vi.mock('@/features/inventory/Actions/aiAnalyzePartImage', () => ({
  aiAnalyzePartImage: vi.fn(),
}))

import { PurchaseTaxProvider } from '@/components/purchase-tax-context'
import { InventoryPartForm } from '@/features/inventory/Components/InventoryPartForm'

type FormProps = React.ComponentProps<typeof InventoryPartForm>

const stocked: NonNullable<FormProps['part']> = {
  id: 'part-1',
  partNumber: 'BRK-001',
  barcode: null,
  name: 'Brake pad set',
  description: null,
  category: null,
  quantity: 4,
  minQuantity: 0,
  unit: 'pcs',
  unitCost: 100,
  costTaxPercent: null,
  sellPrice: 180,
  supplier: null,
  supplierPhone: null,
  supplierEmail: null,
  supplierUrl: null,
  imageUrl: null,
  gallery: [],
  location: null,
  tags: [],
}

function renderForm(rate: number | null, props: Partial<FormProps> = {}) {
  render(
    <PurchaseTaxProvider rate={rate}>
      <InventoryPartForm open onOpenChange={vi.fn()} {...props} />
    </PurchaseTaxProvider>
  )
}

const cost = () => screen.getByLabelText('Unit Cost') as HTMLInputElement
const tag = () => screen.queryByRole('button', { name: 'Net price and purchase tax' })

function typeCost(value: string) {
  fireEvent.focus(cost())
  fireEvent.change(cost(), { target: { value } })
  fireEvent.blur(cost())
}

async function saved(name: 'Add Part' | 'Save Changes') {
  const action = name === 'Add Part' ? createInventoryPart : updateInventoryPart
  fireEvent.click(screen.getByRole('button', { name }))
  await waitFor(() => expect(action).toHaveBeenCalled())
  return action.mock.lastCall?.[0]
}

beforeEach(() => {
  createInventoryPart.mockReset().mockResolvedValue({ success: true })
  updateInventoryPart.mockReset().mockResolvedValue({ success: true })
})

describe('a new part', () => {
  it('has the workshop purchase tax added to the net price typed', async () => {
    renderForm(7)
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'Oil filter' } })
    typeCost('40')

    expect(cost()).toHaveValue(42.8)
    expect(tag()).toHaveTextContent('+7%')
    expect(await saved('Add Part')).toMatchObject({ unitCost: 42.8, costTaxPercent: 7 })
  })

  it('has its sell price worked out from the cost with the tax in', () => {
    renderForm(7, { markupMultiplier: 1.5 })
    typeCost('40')
    expect(screen.getByLabelText('Sell Price')).toHaveValue(64.2)
  })

  it('has the tax added to a price fetched from the supplier link', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ name: 'Oil filter', unitCost: 40 }) }))
    )
    renderForm(7)
    fireEvent.change(screen.getByLabelText('Supplier Link'), {
      target: { value: 'https://supplier.example/oil-filter' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }))
    await waitFor(() => expect(cost()).toHaveValue(42.8))
  })

  it('is an ordinary cost for a workshop with no purchase tax', async () => {
    renderForm(null)
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'Oil filter' } })
    typeCost('40')

    expect(tag()).toBeNull()
    expect(await saved('Add Part')).toMatchObject({ unitCost: 40, costTaxPercent: null })
  })
})

describe('a part stocked before the rate was kept', () => {
  it('keeps its cost, and its rate stays unknown, when something else is saved', async () => {
    renderForm(7, { part: stocked })
    fireEvent.focus(cost())
    fireEvent.blur(cost())

    expect(cost()).toHaveValue(100)
    expect(await saved('Save Changes')).toMatchObject({ unitCost: 100, costTaxPercent: null })
  })

  it('takes the rate without changing when the tax is already in the cost', async () => {
    renderForm(7, { part: stocked })
    expect(tag()).toHaveTextContent('Tax?')
    fireEvent.click(tag() as HTMLElement)
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, 7% is included' }))

    expect(cost()).toHaveValue(100)
    expect(updateInventoryPart).not.toHaveBeenCalled()
    fireEvent.submit(cost().form as HTMLFormElement)
    await waitFor(() => expect(updateInventoryPart).toHaveBeenCalled())
    expect(updateInventoryPart.mock.lastCall?.[0]).toMatchObject({
      unitCost: 100,
      costTaxPercent: 7,
    })
  })

  it('goes up by the tax when it was left out, and keeps its sell price', async () => {
    renderForm(7, { part: stocked, markupMultiplier: 1.5 })
    fireEvent.click(tag() as HTMLElement)
    fireEvent.click(await screen.findByRole('button', { name: 'No, add 7% to the cost' }))

    expect(cost()).toHaveValue(107)
    expect(screen.getByLabelText('Sell Price')).toHaveValue(180)
  })

  it('is asked nothing in a workshop with no purchase tax', () => {
    renderForm(null, { part: stocked })
    expect(tag()).toBeNull()
  })
})

describe('a part with a known rate', () => {
  it('is not moved a cent by clicking into its cost and out again', async () => {
    // No net price in whole cents plus 7% gives 0.08: the nearest, 0.07, comes
    // back as 0.07.
    renderForm(7, { part: { ...stocked, unitCost: 0.08, costTaxPercent: 7 } })
    fireEvent.focus(cost())
    fireEvent.blur(cost())

    expect(cost()).toHaveValue(0.08)
  })
})
