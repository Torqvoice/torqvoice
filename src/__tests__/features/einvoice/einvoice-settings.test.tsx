/**
 * Settings, E-invoicing: the workshop's numbers checked as it types them,
 * what is still missing listed, and saved to the same settings the Company
 * and Payment pages use, so there is one org number and one bank account.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const setSettings = vi.fn()

class NoResize {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}
vi.stubGlobal('ResizeObserver', NoResize)

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('next/image', () => ({ default: (props: { alt: string }) => <span>{props.alt}</span> }))
vi.mock('@/features/settings/Actions/settingsActions', () => ({
  setSettings: async (entries: Record<string, string>) => setSettings(entries),
}))

import { EInvoiceSettings } from '@/app/(authenticated)/settings/einvoicing/einvoice-settings'

const NORWAY = {
  'einvoice.enabled': 'true',
  'workshop.countryCode': 'NO',
  'invoice.orgNumber': '910 079 190',
  'invoice.bankAccount': 'DNB 1503.00.00169',
  'workshop.currencyCode': 'NOK',
}

beforeEach(() => {
  vi.clearAllMocks()
  setSettings.mockResolvedValue({ success: true, data: true })
})

describe('Settings, E-invoicing', () => {
  it('shows the Peppol ID, the derived VAT number and the account it found', () => {
    render(<EInvoiceSettings settings={NORWAY} accessPoint={null} />)
    expect(screen.getByText('Valid. Your Peppol ID is 0192:910079190.')).toBeInTheDocument()
    expect(screen.getByText('NO910079190MVA')).toBeInTheDocument()
    expect(screen.getByText('Found 15030000169.')).toBeInTheDocument()
    expect(screen.getByText('No access point connected yet.')).toBeInTheDocument()
    expect(screen.queryByText('Still needed before the first e-invoice')).toBeNull()
  })

  it('says straight away when the org number is not valid, and lists it as missing', () => {
    render(<EInvoiceSettings settings={NORWAY} accessPoint={null} />)
    fireEvent.change(screen.getByLabelText('Organisation number'), {
      target: { value: '910079191' },
    })
    expect(
      screen.getByText('This is not a valid organisation number in Norway.')
    ).toBeInTheDocument()
    expect(screen.getByText('Still needed before the first e-invoice')).toBeInTheDocument()
    expect(
      screen.getByText('Your organisation number is missing or not valid.')
    ).toBeInTheDocument()
  })

  it('asks about Foretaksregisteret for a Norwegian workshop only', () => {
    render(<EInvoiceSettings settings={NORWAY} accessPoint={null} />)
    expect(screen.getByRole('switch', { name: 'Foretaksregisteret' })).toBeInTheDocument()
  })

  it('says it cannot send from a country it has no scheme for', () => {
    render(
      <EInvoiceSettings settings={{ ...NORWAY, 'workshop.countryCode': 'DE' }} accessPoint={null} />
    )
    expect(screen.getByText(/E-invoices cannot be sent from Germany yet/)).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'Foretaksregisteret' })).toBeNull()
  })

  it('says the e-invoices carry no VAT when the workshop does not charge it', () => {
    render(
      <EInvoiceSettings
        settings={{ ...NORWAY, 'workshop.taxEnabled': 'false' }}
        accessPoint={null}
      />
    )
    expect(screen.getByText(/You do not charge VAT/)).toBeInTheDocument()
    expect(screen.queryByText('Lines without VAT are')).toBeNull()
  })

  it('saves to the org number and bank account the Company and Payment pages use', async () => {
    render(
      <EInvoiceSettings
        settings={NORWAY}
        accessPoint={{ id: 'billit', name: 'Billit', logo: '/images/integrations/billit.svg' }}
      />
    )
    expect(screen.getByText('Connected')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))
    })
    expect(setSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        'einvoice.enabled': 'true',
        'workshop.countryCode': 'NO',
        'invoice.orgNumber': '910 079 190',
        'invoice.bankAccount': 'DNB 1503.00.00169',
        'einvoice.creditNotePrefix': 'CN-',
      })
    )
  })
})
