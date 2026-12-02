/**
 * The E-invoice row of the Send dialog. A buyer in Peppol gets the invoice
 * that way, with their reference, and email starts unticked so it does not
 * reach their books twice. A buyer who cannot receive sees the row disabled
 * with the reason. Quotes never show the row.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getEInvoiceChannel = vi.fn()
const sendEInvoice = vi.fn()

class NoResize {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}
vi.stubGlobal('ResizeObserver', NoResize)

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
vi.mock('@/features/messaging/Actions/getShareChannels', () => ({
  getShareChannels: async () => ({
    success: true,
    data: { email: 'ready', sms: 'ready', whatsapp: 'not_connected', isCloud: true },
  }),
}))
vi.mock('@/features/messaging/Actions/sendDocumentLink', () => ({
  sendQuoteLink: vi.fn(),
  sendInvoiceLink: vi.fn(),
  sendInspectionLink: vi.fn(),
}))
vi.mock('@/features/whatsapp/Actions/whatsappActions', () => ({
  getWhatsappWindowState: async () => ({ success: true, data: { configured: false } }),
}))
vi.mock('@/features/email/Actions/emailPreferenceActions', () => ({
  getAttachPdfDefault: async () => ({ success: true, data: { attachPdf: false } }),
}))
const revealRequiredMeters = vi.fn()
vi.mock('@/features/meters/Lib/requiredMetersReveal', () => ({
  canRevealRequiredMeters: () => true,
  revealRequiredMeters: (...a: unknown[]) => revealRequiredMeters(...a),
}))
vi.mock('@/features/einvoice/Actions/eInvoiceActions', () => ({
  getEInvoiceChannel: async (id: string) => getEInvoiceChannel(id),
  sendEInvoice: async (input: unknown) => sendEInvoice(input),
}))

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  SendDocumentDialog,
  type SendDocumentKind,
} from '@/features/messaging/Components/SendDocumentDialog'

const customer = {
  id: 'c1',
  name: 'Kari Hansen',
  email: 'faktura@fjord.example',
  phone: '+4790000000',
}
const sendEmail = vi.fn()
const onSent = vi.fn()
const onEInvoiceRecorded = vi.fn()
const onOpenChange = vi.fn()

async function show(kind: SendDocumentKind = 'invoice', extra: { preferEmail?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => {
    render(
      <QueryClientProvider client={client}>
        <SendDocumentDialog
          open
          onOpenChange={onOpenChange}
          kind={kind}
          documentId="job1"
          customer={customer}
          sendEmail={sendEmail}
          onSent={onSent}
          onEInvoiceRecorded={onEInvoiceRecorded}
          {...extra}
        />
      </QueryClientProvider>
    )
  })
  await vi.waitFor(() => expect(screen.getByLabelText('Email address')).toBeEnabled())
}

const ready = {
  state: 'ready',
  buyerName: 'Fjordflåten Transport AS',
  peppolId: '0192:910142542',
  reference: 'PO 77812',
  attachPdf: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  sendEmail.mockResolvedValue({ success: true })
  sendEInvoice.mockResolvedValue({
    success: true,
    data: { outcome: 'sent', id: 'e1', status: 'sending', detail: null },
  })
})

describe('the E-invoice row', () => {
  it('is ticked for a buyer in Peppol, names them, carries their reference, and unticks email', async () => {
    getEInvoiceChannel.mockResolvedValue({ success: true, data: ready })
    await show()
    await vi.waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /E-invoice/ })).toBeChecked()
    )
    expect(
      screen.getByDisplayValue('Fjordflåten Transport AS · 0192:910142542')
    ).toBeInTheDocument()
    expect(screen.getByLabelText(/Their reference/)).toHaveValue('PO 77812')
    expect(screen.getByRole('checkbox', { name: /^Email/ })).not.toBeChecked()
    expect(screen.getByText(/does not reach their books twice/)).toBeInTheDocument()
    expect(
      screen.getByText(
        "The invoice goes straight into the customer's accounting system as an e-invoice."
      )
    ).toBeInTheDocument()
    // Ticking email as well brings back the usual line about the link.
    fireEvent.click(screen.getByRole('checkbox', { name: /^Email/ }))
    expect(
      screen.getByText('The customer gets a link to view and download it.')
    ).toBeInTheDocument()
    expect(screen.getByText(/the customer gets this invoice twice/)).toBeInTheDocument()
  })

  it('sends the e-invoice with the reference as typed, and does not email', async () => {
    getEInvoiceChannel.mockResolvedValue({ success: true, data: ready })
    await show()
    await vi.waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /E-invoice/ })).toBeChecked()
    )
    fireEvent.change(screen.getByLabelText(/Their reference/), { target: { value: 'PO 99' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(sendEInvoice).toHaveBeenCalledWith({
      recordId: 'job1',
      buyerReference: 'PO 99',
      attachPdf: true,
    })
    expect(sendEmail).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith('E-invoice sent to Fjordflåten Transport AS')
    expect(onSent).toHaveBeenCalled()
  })

  it('cannot be sent without a reference', async () => {
    getEInvoiceChannel.mockResolvedValue({ success: true, data: { ...ready, reference: '' } })
    await show()
    await vi.waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /E-invoice/ })).toBeChecked()
    )
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  })

  it('does not let email go alone while the ticked e-invoice has no reference', async () => {
    getEInvoiceChannel.mockResolvedValue({ success: true, data: { ...ready, reference: '' } })
    await show()
    await vi.waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /E-invoice/ })).toBeChecked()
    )
    fireEvent.click(screen.getByRole('checkbox', { name: /^Email/ }))
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(screen.getByLabelText(/Their reference/)).toHaveAttribute('aria-invalid', 'true')
    // Unticked on purpose, the email goes on its own.
    fireEvent.click(screen.getByRole('checkbox', { name: /E-invoice/ }))
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('tells the job when a send may have gone, though nothing was confirmed sent', async () => {
    getEInvoiceChannel.mockResolvedValue({ success: true, data: ready })
    sendEInvoice.mockResolvedValue({
      success: true,
      data: { outcome: 'sent', id: 'e1', status: 'uncertain', detail: 'code:unreachable' },
    })
    await show()
    await vi.waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /E-invoice/ })).toBeChecked()
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(onSent).not.toHaveBeenCalled()
    expect(onEInvoiceRecorded).toHaveBeenCalled()
  })

  it('holds the invoice for required readings and shows their boxes, sending nothing else', async () => {
    getEInvoiceChannel.mockResolvedValue({ success: true, data: ready })
    sendEInvoice.mockResolvedValue({
      success: false,
      error: 'Read the odometer before sending the invoice',
      requiredMeters: [{ vehicleMeterId: 'm1' }],
    })
    await show()
    await vi.waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /E-invoice/ })).toBeChecked()
    )
    fireEvent.click(screen.getByRole('checkbox', { name: /^Email/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(sendEmail).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Read the odometer before sending the invoice')
    // Closed so the boxes can take the focus.
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('opened to send by email instead, starts with email ticked and the e-invoice not', async () => {
    getEInvoiceChannel.mockResolvedValue({ success: true, data: ready })
    await show('invoice', { preferEmail: true })
    await vi.waitFor(() => expect(getEInvoiceChannel).toHaveBeenCalled())
    await vi.waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /E-invoice/ })).toBeEnabled()
    )
    expect(screen.getByRole('checkbox', { name: /E-invoice/ })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /^Email/ })).toBeChecked()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(sendEmail).toHaveBeenCalled()
    expect(sendEInvoice).not.toHaveBeenCalled()
  })

  it("shows the access point's refusal in its own words and keeps the dialog for another try", async () => {
    getEInvoiceChannel.mockResolvedValue({ success: true, data: ready })
    sendEInvoice.mockResolvedValue({
      success: true,
      data: { outcome: 'sent', id: 'e1', status: 'failed', detail: 'Unknown buyer reference' },
    })
    await show()
    await vi.waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /E-invoice/ })).toBeChecked()
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(toast.error).toHaveBeenCalledWith('The e-invoice was not sent: Unknown buyer reference')
    expect(onSent).not.toHaveBeenCalled()
  })

  it('is disabled with the reason for a buyer not in Peppol, and email stays as it was', async () => {
    getEInvoiceChannel.mockResolvedValue({
      success: true,
      data: { state: 'notRegistered', buyerName: 'Ola Nordmann', peppolId: '0192:910182137' },
    })
    await show()
    await vi.waitFor(() =>
      expect(
        screen.getByText(/Ola Nordmann does not receive e-invoices \(not in Peppol\)/)
      ).toBeInTheDocument()
    )
    expect(screen.getByRole('checkbox', { name: /E-invoice/ })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: /^Email/ })).toBeChecked()
  })

  it('points to the settings while e-invoicing is not set up', async () => {
    getEInvoiceChannel.mockResolvedValue({
      success: true,
      data: { state: 'setup', problem: 'sellerOrgNumber' },
    })
    await show()
    await vi.waitFor(() =>
      expect(
        screen.getByText(/Your organisation number is missing or not valid/)
      ).toBeInTheDocument()
    )
    expect(screen.getByRole('link', { name: 'Open Settings' })).toHaveAttribute(
      'href',
      '/settings/einvoicing'
    )
  })

  it('is not there when the workshop has e-invoicing off, nor for a quote', async () => {
    getEInvoiceChannel.mockResolvedValue({ success: true, data: { state: 'off' } })
    await show()
    expect(screen.queryByRole('checkbox', { name: /E-invoice/ })).toBeNull()
    cleanup()
    getEInvoiceChannel.mockClear()
    await show('quote')
    expect(getEInvoiceChannel).not.toHaveBeenCalled()
  })
})
