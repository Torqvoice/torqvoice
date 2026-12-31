/**
 * What the part form says about the count when a saved part is edited.
 *
 * The form used to send the quantity it had loaded with every save. A price
 * changed while a job was using the part put the old count back, and a part
 * below zero could not be saved at all.
 */

import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/hooks/use-native-camera', () => ({ useNativeCamera: () => false }))
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: vi.fn() }) }))
vi.mock('@/features/inventory/Actions/aiAnalyzePartImage', () => ({ aiAnalyzePartImage: vi.fn() }))
const updateInventoryPart = vi.hoisted(() => vi.fn())
const adjustInventoryStock = vi.hoisted(() => vi.fn())
vi.mock('@/features/inventory/Actions/inventoryActions', () => ({
  createInventoryPart: vi.fn(),
  updateInventoryPart,
  adjustInventoryStock,
  deleteOrphanedUploads: vi.fn(),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { InventoryPartForm } from '@/features/inventory/Components/InventoryPartForm'
import { BarcodeScanActionDialog } from '@/features/inventory/Components/BarcodeScanActionDialog'

// The Track stock switch measures itself, and jsdom has nothing to measure with.
globalThis.ResizeObserver ??= class {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}

const part = {
  id: 'p1',
  partNumber: null,
  barcode: null,
  name: 'Brake pad set',
  description: null,
  category: null,
  quantity: 4,
  minQuantity: 0,
  trackStock: true,
  unit: 'pcs',
  unitCost: 10,
  sellPrice: 25,
  supplier: null,
  supplierPhone: null,
  supplierEmail: null,
  supplierUrl: null,
  imageUrl: null,
  gallery: [],
  location: null,
  tags: [],
}

beforeEach(() => {
  updateInventoryPart.mockReset().mockResolvedValue({ success: true })
  adjustInventoryStock.mockReset()
  toast.error.mockReset()
})

const save = () => userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

async function retype(label: string, value: string) {
  const field = screen.getByLabelText(label)
  await userEvent.clear(field)
  await userEvent.type(field, value)
}

describe('editing a saved part', () => {
  it('leaves the count out of a save that only changes the price', async () => {
    render(<InventoryPartForm open onOpenChange={vi.fn()} part={part} />)
    await retype('Sell Price', '30')
    await save()
    expect(updateInventoryPart.mock.calls[0][0]).toMatchObject({ id: 'p1', sellPrice: 30 })
    expect(updateInventoryPart.mock.calls[0][0].quantity).toBeUndefined()
  })

  it('sends the count when it was typed over', async () => {
    render(<InventoryPartForm open onOpenChange={vi.fn()} part={part} />)
    await retype('Quantity', '9')
    await save()
    expect(updateInventoryPart.mock.calls[0][0]).toMatchObject({ quantity: 9 })
  })

  it('saves a part that jobs took below zero', async () => {
    render(<InventoryPartForm open onOpenChange={vi.fn()} part={{ ...part, quantity: -3 }} />)
    expect(screen.getByLabelText('Quantity')).toBeValid()
    await save()
    expect(updateInventoryPart).toHaveBeenCalledTimes(1)
    expect(updateInventoryPart.mock.calls[0][0].quantity).toBeUndefined()
  })
})

describe('adding stock after a scan', () => {
  it('says why when the stock could not be added', async () => {
    adjustInventoryStock.mockResolvedValue({ success: false, error: 'Part not found' })
    render(
      <BarcodeScanActionDialog
        open
        onOpenChange={vi.fn()}
        part={part}
        barcode="123"
        onEditPart={vi.fn()}
        onCreatePart={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: '+1' }))
    expect(toast.error).toHaveBeenCalledWith('Part not found')
  })
})

/** The page that shows the form: it goes away when the form closes itself. */
function FormOnPage() {
  const [open, setOpen] = useState(true)
  return (
    <InventoryPartForm
      open={open}
      onOpenChange={setOpen}
      part={{
        ...part,
        gallery: [
          { id: 'i1', url: '/a.jpg', fileName: null, description: null, sortOrder: 0 },
          { id: 'i2', url: '/b.jpg', fileName: null, description: null, sortOrder: 1 },
        ],
      }}
    />
  )
}

describe("looking at a part's picture while editing it", () => {
  it('shows it large and comes back to the form with what was typed', async () => {
    render(<FormOnPage />)
    await retype('Sell Price', '30')
    await userEvent.click(screen.getByAltText('Part 1'))

    expect(await screen.findByRole('dialog', { name: 'Image 1 / 2' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(screen.getByRole('dialog', { name: 'Image 2 / 2' })).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')
    await save()
    expect(updateInventoryPart.mock.calls[0][0]).toMatchObject({ id: 'p1', sellPrice: 30 })
  })
})
