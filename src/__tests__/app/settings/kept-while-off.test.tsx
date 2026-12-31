/**
 * What a settings page keeps, and what it refuses to save.
 *
 * Turning tax off erased the rate, and turning the markup table off erased the
 * table. A purchase tax over 100 and a half-filled row were dropped in silence
 * while the page said "saved".
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { readWorkshopTax } from '@/features/settings/Lib/workshopTax'

const setSettings = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}))
vi.mock('@/features/settings/Actions/settingsActions', () => ({ setSettings }))
vi.mock('@/features/workboard/Actions/technicianActions', () => ({
  assignTechToUnassignedWorkOrders: vi.fn(),
  createTechnician: vi.fn(),
}))

import { TaxSettings } from '@/app/(authenticated)/settings/tax/tax-settings'
import { WorkshopSettings } from '@/app/(authenticated)/settings/workshop/workshop-settings'

const save = (container: HTMLElement) =>
  fireEvent.click(container.querySelector('[data-save-shortcut]') as HTMLElement)
const press = (container: HTMLElement, id: string) =>
  fireEvent.click(container.querySelector(`#${id}`) as HTMLElement)
const saved = async (): Promise<Record<string, string>> => {
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  return setSettings.mock.calls.at(-1)?.[0]
}

beforeEach(() => {
  vi.clearAllMocks()
  setSettings.mockResolvedValue({ success: true })
})

describe('turning tax off', () => {
  const tax = (settings: Record<string, string>) =>
    render(
      <TaxSettings settings={settings} taxBackfillCounts={{ serviceRecords: 0, quotes: 0 }} />,
      { wrapper: ConfirmProvider }
    ).container

  it('keeps the rate for when it comes back, and charges nothing meanwhile', async () => {
    const page = tax({
      [SETTING_KEYS.TAX_ENABLED]: 'true',
      [SETTING_KEYS.DEFAULT_TAX_RATE]: '25',
    })
    press(page, 'taxEnabled')
    save(page)

    const stored = await saved()
    expect(stored[SETTING_KEYS.TAX_ENABLED]).toBe('false')
    expect(stored[SETTING_KEYS.DEFAULT_TAX_RATE]).toBe('25')
    expect(readWorkshopTax(stored).rate).toBe(0)
  })

  it('brings the rate back when it is turned on again', () => {
    const page = tax({
      [SETTING_KEYS.TAX_ENABLED]: 'false',
      [SETTING_KEYS.DEFAULT_TAX_RATE]: '25',
    })
    press(page, 'taxEnabled')
    expect(page.querySelector('#defaultTaxRate')).toHaveValue(25)
  })
})

describe('the markup table', () => {
  const bands = JSON.stringify([
    { upTo: 50, percent: 80 },
    { upTo: null, percent: 30 },
  ])
  const workshop = (settings: Record<string, string>) =>
    render(<WorkshopSettings settings={settings} technicians={[]} />, { wrapper: ConfirmProvider })
      .container

  it('is not used once it is off, and is there when it is turned on again', async () => {
    const page = workshop({ [SETTING_KEYS.PARTS_MARKUP_TIERS]: bands })
    press(page, 'useMarkupMatrix')
    save(page)
    const stored = await saved()
    expect(stored[SETTING_KEYS.PARTS_MARKUP_TIERS]).toBe('')

    const again = workshop(stored)
    expect(again.querySelector('#useMarkupMatrix')).toHaveAttribute('aria-checked', 'false')
    press(again, 'useMarkupMatrix')
    expect(screen.getByDisplayValue('80')).toBeInTheDocument()
    expect(screen.getByDisplayValue('50')).toBeInTheDocument()
  })

  it('is not saved with a row half filled in', () => {
    const page = workshop({ [SETTING_KEYS.PARTS_MARKUP_TIERS]: bands })
    fireEvent.change(screen.getByDisplayValue('80'), { target: { value: '' } })
    save(page)
    expect(setSettings).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      'Not saved. Fill in every row of the markup table, or remove the row.'
    )
  })

  it('refuses a purchase tax over 100 instead of dropping it', () => {
    const page = workshop({})
    fireEvent.change(page.querySelector('#purchaseTaxPercent') as HTMLElement, {
      target: { value: '120' },
    })
    expect(screen.getByText('Purchase tax has to be between 0 and 100.')).toBeInTheDocument()
    save(page)
    expect(setSettings).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})
