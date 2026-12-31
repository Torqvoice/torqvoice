/**
 * Settings, Templates, after choosing another design for the invoice.
 *
 * The page had a "Save Invoice Template" button under the designs, from when
 * the colours were edited here. It wrote back the look the page was opened
 * with, so "Set as default" followed by Save undid the design just chosen.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const setSetting = vi.hoisted(() => vi.fn())
const setSettings = vi.hoisted(() => vi.fn())
const address = vi.hoisted(() => ({ query: '' }))
const applyDocumentDesign = vi.hoisted(() => vi.fn())

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(address.query),
}))
vi.mock('@/features/settings/Actions/settingsActions', () => ({ setSetting, setSettings }))
vi.mock('@/features/invoice-designer/Actions/documentDesignActions', () => ({
  applyDocumentDesign,
  setDocumentDesignRule: vi.fn(),
}))
vi.mock('@/features/invoice-designer/Components/PresetPreview', () => ({
  DesignPreview: () => null,
  PresetPreview: () => null,
}))
vi.mock('@/features/inspections/Components/TemplateListClient', () => ({
  TemplateListClient: () => null,
}))
vi.mock('@/features/condition-map/Components/MarkTypeSettings', () => ({
  MarkTypeSettings: () => null,
}))

import { TemplateSettings } from '@/app/(authenticated)/settings/templates/template-settings'

beforeEach(() => {
  vi.clearAllMocks()
  applyDocumentDesign.mockResolvedValue({ success: true })
  setSetting.mockResolvedValue({ success: true })
  setSettings.mockResolvedValue({ success: true })
})

describe('Settings, Templates', () => {
  it.each([
    ['invoice', ''],
    ['quotation', 'tab=quotation'],
  ])('leaves the chosen %s design alone: there is nothing here to save over it', async (_doc, query) => {
    address.query = query
    render(
      <TemplateSettings
        savedDesigns={[{ id: 'd1', name: 'Our blue one', documentType: 'invoice' } as never]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Set as default' }))
    await waitFor(() => expect(applyDocumentDesign).toHaveBeenCalledWith('d1'))

    expect(screen.queryByRole('button', { name: /save/i })).toBeNull()
    expect(setSetting).not.toHaveBeenCalled()
    expect(setSettings).not.toHaveBeenCalled()
  })
})
