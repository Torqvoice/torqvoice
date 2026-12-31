/**
 * The part form and the importer stay mounted while they are closed, and whose
 * AI a workshop is on may have changed by the time they are opened again.
 */
import { act, fireEvent, render as renderBare, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { ConfirmProvider } from '@/components/confirm-dialog'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// biome-ignore lint/suspicious/noEmptyBlockStatements: a stub that listens to nothing
const noop = () => {}
vi.stubGlobal('matchMedia', (query: string) => ({
  matches: false,
  media: query,
  addEventListener: noop,
  removeEventListener: noop,
}))
class NoResize {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}
vi.stubGlobal('ResizeObserver', NoResize)

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() } }))
vi.mock('@/features/inventory/Actions/inventoryActions', () => ({
  createInventoryPart: vi.fn(),
  updateInventoryPart: vi.fn(),
  deleteOrphanedUploads: vi.fn(),
}))
vi.mock('@/features/inventory/Actions/aiAnalyzePartImage', () => ({ aiAnalyzePartImage: vi.fn() }))
vi.mock('@/features/import/Actions/importActions', () => ({
  dryRunImport: vi.fn(),
  commitImport: vi.fn(),
  getImportPlanPage: vi.fn(),
  getImportProgress: vi.fn(),
  getImportReportCsv: vi.fn(),
  suggestMappingWithAi: vi.fn(),
  undoImportBatch: vi.fn(),
}))

import { IncludedAiProvider } from '@/features/ai/Components/IncludedAi'
import { ImportWizard } from '@/features/import/Components/ImportWizard'
import { InventoryPartForm } from '@/features/inventory/Components/InventoryPartForm'

// The forms ask before closing through the shared confirm dialog, so every
// render sits inside its provider, as the app's layout does.
const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

const status = vi.fn()
const inWorkshop = (children: ReactNode) => (
  <IncludedAiProvider workshop="org" possible included={false} status={status}>
    {children}
  </IncludedAiProvider>
)
const says = (included: boolean) => ({ success: true, data: { included } })
beforeEach(() => status.mockReset().mockResolvedValue(says(false)))

describe('the part form', () => {
  const form = (open: boolean) =>
    inWorkshop(
      <InventoryPartForm
        open={open}
        onOpenChange={vi.fn()}
        part={
          {
            id: 'p1',
            name: 'ZZ pads',
            tags: [],
            trackStock: true,
            quantity: 1,
            gallery: [{ url: '/zz.jpg', fileName: 'zz.jpg' }],
          } as never
        }
      />
    )

  it('does not ask while it is closed, and asks each time it opens', async () => {
    const { rerender } = render(form(false))
    await act(async () => undefined)
    expect(status).not.toHaveBeenCalled()

    rerender(form(true))
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1))
    expect(screen.queryByText(/photos of this part/)).not.toBeInTheDocument()

    rerender(form(false))
    status.mockResolvedValue(says(true))
    rerender(form(true))
    expect(await screen.findByText(/photos of this part/)).toBeInTheDocument()
    expect(status).toHaveBeenCalledTimes(2)
  })
})

describe('the importer', () => {
  const wizard = (open: boolean) =>
    inWorkshop(<ImportWizard open={open} onOpenChange={vi.fn()} entity="customers" lockEntity />)

  it('asks again for the next file', async () => {
    let file = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        file += 1
        return Response.json({
          token: `t${file}`,
          fileName: `${file}.csv`,
          format: 'csv',
          sheetName: null,
          delimiter: ',',
          encoding: 'UTF-8',
          columns: ['Kunde'],
          sampleRows: [['ZZ Kari']],
          totalRows: 1,
          suggestion: {
            mapping: {},
            source: {},
            presetId: null,
            dateFormat: 'auto',
            decimalSeparator: 'auto',
          },
          fields: [],
          presets: [],
          defaults: { countryCode: '' },
          aiAvailable: true,
        })
      })
    )
    const { container } = render(wizard(true))
    const choose = () => {
      const input = container.ownerDocument.querySelector('input[type="file"]') as HTMLInputElement
      fireEvent.change(input, { target: { files: [new File(['x'], 'zz.csv')] } })
    }
    choose()
    await screen.findByText('1.csv')
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: /another file/i }))
    status.mockResolvedValue(says(true))
    choose()
    await screen.findByText('2.csv')
    expect(await screen.findByText(/column names and a few values/)).toBeInTheDocument()
    expect(status).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })
})
