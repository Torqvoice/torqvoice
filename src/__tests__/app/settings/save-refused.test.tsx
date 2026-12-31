/**
 * Pressing Save on a settings page says "saved" only when it was saved.
 *
 * A server action answers a refusal, it does not throw one: signed out in
 * another tab, a restore running, a plan without the feature. Nine pages
 * never read the answer and showed the green "saved" message regardless.
 */
import { fireEvent, render, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'

const setSettings = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))

vi.mock('sonner', () => ({ toast }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/settings',
}))
vi.mock('@/features/settings/Actions/settingsActions', () => ({ setSettings }))
vi.mock('@/features/settings/Actions/getLastInvoiceNumber', () => ({
  getLastInvoiceNumber: vi.fn(),
}))
vi.mock('@/i18n/actions', () => ({ setLocale: vi.fn() }))
vi.mock('@/features/workboard/Actions/technicianActions', () => ({
  assignTechToUnassignedWorkOrders: vi.fn(),
  createTechnician: vi.fn(),
}))

import { AlertsSettings } from '@/app/(authenticated)/settings/alerts/alerts-settings'
import { InvoiceSettings } from '@/app/(authenticated)/settings/invoice/invoice-settings'
import { LocalizationSettings } from '@/app/(authenticated)/settings/localization/localization-settings'
import { MaintenanceSettings } from '@/app/(authenticated)/settings/maintenance/maintenance-settings'
import { PaymentSettings } from '@/app/(authenticated)/settings/payment/payment-settings'
import { TaxSettings } from '@/app/(authenticated)/settings/tax/tax-settings'
import { TireHotelSettings } from '@/app/(authenticated)/settings/tire-hotel/tire-hotel-settings'
import { WorkshopSettings } from '@/app/(authenticated)/settings/workshop/workshop-settings'

const pages: [string, ReactElement][] = [
  ['alerts', <AlertsSettings key="a" settings={{}} />],
  [
    'invoice',
    <InvoiceSettings
      key="i"
      settings={{}}
      numbering={{ last: null, next: '1001', year: '2026', month: '12' }}
      customFields={[]}
      customFieldsEnabled={false}
    />,
  ],
  ['localization', <LocalizationSettings key="l" settings={{}} />],
  ['maintenance', <MaintenanceSettings key="m" settings={{}} />],
  ['payment', <PaymentSettings key="p" settings={{}} orgId="org-1" providers={[]} />],
  [
    'tax',
    <TaxSettings key="t" settings={{}} taxBackfillCounts={{ serviceRecords: 0, quotes: 0 }} />,
  ],
  ['tire hotel', <TireHotelSettings key="h" settings={{}} />],
  ['workshop', <WorkshopSettings key="w" settings={{}} technicians={[]} />],
]

/** Every Save on the page, pressed. Alerts has one for each of its cards. */
function pressSave(container: HTMLElement) {
  const buttons = container.querySelectorAll<HTMLElement>('[data-save-shortcut]')
  expect(buttons.length).toBeGreaterThan(0)
  for (const button of buttons) fireEvent.click(button)
  return buttons.length
}

beforeEach(() => {
  vi.clearAllMocks()
  setSettings.mockResolvedValue({ success: true })
})

describe.each(pages)('Save on the %s page', (_name, page) => {
  it('says so when it was saved', async () => {
    const { container } = render(page, { wrapper: ConfirmProvider })
    const saves = pressSave(container)
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(saves))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it.each([
    [
      'refused because the person is signed out',
      () => Promise.resolve({ success: false, error: 'Signed out', signedOut: true }),
      'You have been signed out. Sign in again and save once more.',
    ],
    [
      'refused for another reason',
      () => Promise.resolve({ success: false, error: 'A backup is being restored' }),
      'A backup is being restored',
    ],
    [
      'cut off by the network',
      () => Promise.reject(new Error('Failed to fetch')),
      'The server did not answer. Check the internet connection and try again.',
    ],
  ])('does not say "saved" when it was %s, and can be pressed again', async (_how, answer, why) => {
    setSettings.mockImplementation(answer)
    const { container } = render(page, { wrapper: ConfirmProvider })
    const saves = pressSave(container)

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(saves))
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Your changes were not saved', { description: why })
    for (const button of container.querySelectorAll('[data-save-shortcut]')) {
      expect(button).toBeEnabled()
    }
  })
})

describe('a language setting that could not be saved', () => {
  it('puts the customer language switch back', async () => {
    setSettings.mockResolvedValue({ success: false, error: 'Signed out', signedOut: true })
    const { container } = render(<LocalizationSettings settings={{}} />)
    const control = container.querySelector('#localization-force-customer-locale [role=switch]')
    if (!control) throw new Error('switch not found')

    fireEvent.click(control)
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(control).toHaveAttribute('aria-checked', 'false')
  })
})
