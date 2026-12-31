/**
 * What a barcode scan on the inventory list leads to.
 *
 * Edit Part did nothing for a part further down the list than was loaded, or
 * outside the search being looked at. The last scanned code turned up in the
 * next Add Part, which then could not be saved. And the amount typed for one
 * part was still there for the next.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/inventory',
  useSearchParams: () => new URLSearchParams(),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: vi.fn() }) }))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@/hooks/use-native-camera', () => ({ useNativeCamera: () => false }))
vi.mock('@/hooks/use-remembered-sort', () => ({ useRememberedSort: vi.fn() }))
vi.mock('@/components/barcode-scanner-dialog', () => ({ BarcodeScannerDialog: () => null }))
const scanner = vi.hoisted(() => ({ onScan: (_code: string) => undefined as unknown }))
vi.mock('@/hooks/use-hardware-scanner', () => ({
  useHardwareScanner: ({ onScan }: { onScan: (code: string) => unknown }) => {
    scanner.onScan = onScan
  },
}))
const lookupPartByBarcode = vi.hoisted(() => vi.fn())
vi.mock('@/features/inventory/Actions/lookupPartByBarcode', () => ({ lookupPartByBarcode }))
vi.mock('@/features/inventory/Actions/aiAnalyzePartImage', () => ({ aiAnalyzePartImage: vi.fn() }))
vi.mock('@/features/inventory/Actions/getInventoryRows', () => ({ getInventoryRows: vi.fn() }))
const actions = vi.hoisted(() => ({
  getInventoryPart: vi.fn(),
  adjustInventoryStock: vi.fn(),
  createInventoryPart: vi.fn(),
  updateInventoryPart: vi.fn(),
  deleteInventoryPart: vi.fn(),
  deleteInventoryParts: vi.fn(),
  deleteOrphanedUploads: vi.fn(),
  applyMarkupToAll: vi.fn(),
}))
vi.mock('@/features/inventory/Actions/inventoryActions', () => actions)

import { InventoryClient } from '@/app/(authenticated)/inventory/inventory-client'

const filter = {
  id: 'p900',
  partNumber: 'W712',
  barcode: '4011558731207',
  name: 'Oil filter W712',
  description: null,
  category: null,
  quantity: 3,
  minQuantity: 0,
  trackStock: true,
  unit: null,
  unitCost: 4,
  sellPrice: 9,
  supplier: null,
  supplierPhone: null,
  supplierEmail: null,
  supplierUrl: null,
  imageUrl: null,
  gallery: [],
  location: null,
  tags: [],
}

function renderList() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <InventoryClient
        // The scanned part is not among the rows this page has loaded.
        data={{ rows: [], nextCursor: null, total: 0, renderId: 'render-1' }}
        search="brake"
        category=""
        categories={[]}
      />
    </QueryClientProvider>
  )
}
const scan = (code: string) => act(async () => void (await scanner.onScan(code)))

beforeEach(() => {
  vi.clearAllMocks()
  lookupPartByBarcode.mockResolvedValue({ success: true, data: filter })
  actions.getInventoryPart.mockResolvedValue({ success: true, data: filter })
  actions.adjustInventoryStock.mockResolvedValue({ success: true, data: { quantity: 15 } })
})

describe('scanning a part on the inventory list', () => {
  it('opens a part that is not among the loaded rows for editing', async () => {
    const user = userEvent.setup()
    renderList()
    await scan(filter.barcode)
    await user.click(screen.getByRole('button', { name: 'Edit Part' }))
    const form = await screen.findByRole('dialog', { name: 'Edit Part' })
    expect(within(form).getByLabelText(/^Name/)).toHaveValue('Oil filter W712')
  })

  it('does not put the last scanned code on the next new part', async () => {
    const user = userEvent.setup()
    renderList()
    await scan(filter.barcode)
    await user.keyboard('{Escape}')
    await user.click(screen.getAllByRole('button', { name: 'Add Part' })[0])
    expect(screen.getByLabelText('Barcode')).toHaveValue('')
  })

  it('still puts the code on a part created from the scan', async () => {
    const user = userEvent.setup()
    lookupPartByBarcode.mockResolvedValue({ success: true, data: null })
    renderList()
    await scan('5901234123457')
    await user.click(screen.getByRole('button', { name: 'Create New Part' }))
    expect(screen.getByLabelText('Barcode')).toHaveValue('5901234123457')
  })

  it('starts the next part with no amount typed', async () => {
    const user = userEvent.setup()
    renderList()
    await scan(filter.barcode)
    await user.type(screen.getByPlaceholderText('Qty...'), '12')
    await user.keyboard('{Escape}')
    await scan('4006633374644')
    expect(screen.getByPlaceholderText('Qty...')).toHaveValue(null)
  })

  it('says so when the lookup fails, rather than offering to create the part', async () => {
    lookupPartByBarcode.mockRejectedValue(new Error('offline'))
    renderList()
    await scan(filter.barcode)
    expect(toast.error).toHaveBeenCalledWith(
      'Could not look up the part. Check the connection and try again.'
    )
    expect(screen.queryByRole('button', { name: 'Create New Part' })).not.toBeInTheDocument()
  })
})
