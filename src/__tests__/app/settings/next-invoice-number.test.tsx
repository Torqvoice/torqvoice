/**
 * "Next invoice number" says which number is really next, and refuses one the
 * numbering would pass over.
 *
 * The field took any number and said the next invoice would use it. A number
 * at or below the last one was then ignored when the next job was made.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'

const setSettings = vi.hoisted(() => vi.fn())
const getLastInvoiceNumber = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/settings/invoice',
}))
vi.mock('@/features/settings/Actions/settingsActions', () => ({ setSettings }))
vi.mock('@/features/settings/Actions/getLastInvoiceNumber', () => ({ getLastInvoiceNumber }))

import { InvoiceSettings } from '@/app/(authenticated)/settings/invoice/invoice-settings'

function open(settings: Record<string, string> = {}) {
  const { container } = render(
    <InvoiceSettings
      settings={settings}
      numbering={{ last: '1071', next: '1072', year: '2026', month: '12' }}
      customFields={[]}
      customFieldsEnabled={false}
    />,
    { wrapper: ConfirmProvider }
  )
  const field = container.querySelector('#invoiceStartNumber') as HTMLInputElement
  return {
    field,
    type: (value: string) => fireEvent.change(field, { target: { value } }),
    save: () => fireEvent.click(container.querySelector('[data-save-shortcut]') as HTMLElement),
    hint: () => field.closest('div')?.parentElement?.textContent ?? '',
  }
}
const TOO_LOW = 'Your last number is 1071. The next number has to be higher.'

beforeEach(() => {
  vi.clearAllMocks()
  setSettings.mockResolvedValue({ success: true })
  getLastInvoiceNumber.mockResolvedValue({ success: true, data: { last: '1071' } })
})

describe('Next Invoice Number', () => {
  it('shows the number that follows, and the typed one instead of it', () => {
    const { type, hint } = open()
    expect(hint()).toContain('The next new work order gets 2026-1072')
    type('5000')
    expect(hint()).toContain('The next new work order gets 2026-5000')
  })

  it('refuses a number that is already used', async () => {
    const { type, save } = open()
    type('1050')
    expect(screen.getByText(TOO_LOW)).toBeInTheDocument()
    save()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(TOO_LOW))
    expect(setSettings).not.toHaveBeenCalled()
  })

  it('refuses one that was taken after the page was opened', async () => {
    const { type, save } = open()
    getLastInvoiceNumber.mockResolvedValue({ success: true, data: { last: '1080' } })
    type('1075')
    save()
    expect(
      await screen.findByText('Your last number is 1080. The next number has to be higher.')
    ).toBeInTheDocument()
    expect(setSettings).not.toHaveBeenCalled()
  })

  it('saves a higher one', async () => {
    const { type, save } = open()
    type('5000')
    save()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(setSettings.mock.calls[0][0]).toMatchObject({
      [SETTING_KEYS.INVOICE_START_NUMBER]: '5000',
    })
  })

  it('does not show a stored number that can no longer be used', () => {
    const { field, hint } = open({ [SETTING_KEYS.INVOICE_START_NUMBER]: '1' })
    expect(field).toHaveValue(null)
    expect(hint()).toContain('2026-1072')
  })
})
