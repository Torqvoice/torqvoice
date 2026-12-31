import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// One router for every render, as the app's is.
const router = vi.hoisted(() => ({ refresh: vi.fn() }))
const { refresh } = router
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => router,
}))

import share from '../../../../messages/en/share.json'
import { InvoiceView } from '@/app/(public)/share/invoice/[orgId]/[token]/invoice-view'
import { buildInvoicePrintSpec } from '@/features/invoice-designer/Pdf/buildInvoicePrint'

const messages = share.invoice

const WORKSHOP = {
  name: 'Speed Shop',
  address: '123 Main St',
  phone: '555-1234',
  email: 'shop@example.com',
}

const VEHICLE = {
  make: 'Honda',
  model: 'Civic',
  year: 2019,
  vin: 'VIN999',
  licensePlate: 'XYZ-789',
  mileage: 55000,
  customer: {
    name: 'Bob Builder',
    email: 'bob@example.com',
    phone: '555-0001',
    address: '99 Build St',
    company: null,
  },
}

const BASE_RECORD = {
  id: 'inv-1',
  title: 'Full Service',
  description: null,
  type: 'service',
  status: 'completed',
  serviceDate: new Date('2024-03-10'),
  startDateTime: new Date('2024-03-10'),
  invoiceDate: new Date('2024-03-10'),
  invoiceDueDate: null,
  shopName: null,
  techName: 'Alice',
  mileage: 55000,
  diagnosticNotes: null,
  invoiceNotes: null,
  subtotal: 200,
  taxRate: 0,
  taxAmount: 0,
  totalAmount: 200,
  cost: 200,
  invoiceNumber: 'INV-0001',
  manuallyPaid: false,
  discountType: null,
  discountValue: 0,
  discountAmount: 0,
  warrantyMonths: null,
  warrantyMileage: null,
  warrantyExpiresAt: null,
  warrantyNotes: null,
  partItems: [],
  laborItems: [],
  payments: [],
  attachments: [],
  vehicle: VEHICLE,
}

const DEFAULT_PROPS = {
  record: BASE_RECORD,
  workshop: WORKSHOP,
  currencyCode: 'USD',
  orgId: 'org-1',
  token: 'tok-xyz',
  enabledProviders: [],
}

/**
 * The sheet is built server-side in production; the tests build it the same
 * way from the record, so what they assert on is what a customer sees.
 */
function sheetOf(props: any) {
  const record = props.record
  const paid = (record.payments ?? []).reduce(
    (sum: number, p: { amount: number }) => sum + p.amount,
    0
  )
  const total = record.totalAmount > 0 ? record.totalAmount : record.cost
  const paymentSummary =
    (record.payments ?? []).length > 0 || record.manuallyPaid
      ? {
          totalPaid: record.manuallyPaid ? total : paid,
          payments: (record.payments ?? []).map(
            (p: { amount: number; date: Date; method: string }) => ({
              amount: p.amount,
              date: String(p.date),
              method: p.method,
            })
          ),
        }
      : undefined
  return buildInvoicePrintSpec({
    data: record,
    workshop: WORKSHOP,
    invoiceSettings: { currencyCode: props.currencyCode },
    paymentSummary,
  })
}

function renderView(props: any) {
  return render(<InvoiceView spec={sheetOf(props)} {...props} />)
}

/**
 * The sheet the customer opens has to wear the same typeface as the designer
 * promised. It is built by the same generator, so the trap is the same one:
 * a line that mentions a font at all overrides what it inherits, and a blank
 * one silently reset the panels to the default face.
 */
describe('the typeface a customer sees', () => {
  it('carries the chosen font into the panels, not just the headings', () => {
    const spec = buildInvoicePrintSpec({
      data: DEFAULT_PROPS.record,
      workshop: WORKSHOP,
      invoiceSettings: { currencyCode: 'EUR' },
      template: { fontFamily: 'Montserrat' },
    })
    expect(spec.page.fontFamily).toBe('Montserrat')
    for (const id of ['customer', 'vehicle']) {
      const block = spec.blocks.find((b) => b.id === id)
      if (!block) continue
      expect(block.text?.fontFamily, `${id} lost the sheet's font`).toBe('Montserrat')
      const fonts = JSON.stringify(block.content).match(/"fontFamily":"[^"]*"/g) ?? []
      expect(new Set(fonts), `${id} has a line in another face`).toEqual(
        new Set(fonts.length ? ['"fontFamily":"Montserrat"'] : [])
      )
    }
  })

  it('renders that font onto the page the customer opens', () => {
    const spec = buildInvoicePrintSpec({
      data: DEFAULT_PROPS.record,
      workshop: WORKSHOP,
      invoiceSettings: { currencyCode: 'EUR' },
      template: { fontFamily: 'Montserrat' },
    })
    const { container } = render(<InvoiceView spec={spec} {...DEFAULT_PROPS} />)
    // The sheet sets the family as a real CSS stack, so a customer without
    // the face installed still falls back sensibly rather than to nothing.
    expect(container.innerHTML).toContain('Montserrat')
  })
})

let mockFetch: ReturnType<typeof vi.fn>

beforeAll(() => {
  URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url')
  URL.revokeObjectURL = vi.fn()
})

beforeEach(() => {
  vi.resetAllMocks()
  URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url')
  URL.revokeObjectURL = vi.fn()
  mockFetch = vi
    .fn()
    .mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: true }) })
  vi.stubGlobal('fetch', mockFetch)
  // Default: no payment params in URL
  vi.stubGlobal('location', {
    search: '',
    pathname: '/share/invoice/org-1/tok-xyz',
    href: 'http://localhost/share/invoice/org-1/tok-xyz',
  })
  vi.stubGlobal('history', { replaceState: vi.fn() })
})

describe('InvoiceView', () => {
  describe('rendering', () => {
    it('renders invoice number and title', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.getAllByText('INV-0001').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Full Service').length).toBeGreaterThanOrEqual(1)
    })

    it('renders Download PDF button', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.getByRole('button', { name: /download pdf/i })).toBeInTheDocument()
    })

    it('renders customer info in Bill To section', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.getAllByText('Bill To').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Bob Builder').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('bob@example.com').length).toBeGreaterThanOrEqual(1)
    })

    it('renders vehicle info', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.getAllByText('2019 Honda Civic').length).toBeGreaterThanOrEqual(1)
    })

    it('renders technician name', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.getAllByText('Tech: Alice').length).toBeGreaterThanOrEqual(1)
    })

    it('renders parts table when parts are present', () => {
      const props = {
        ...DEFAULT_PROPS,
        record: {
          ...BASE_RECORD,
          partItems: [
            { partNumber: 'B-200', name: 'Brake Pads', quantity: 2, unitPrice: 45, total: 90 },
          ],
        },
      }
      renderView(props)
      expect(screen.getAllByText('Parts').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Brake Pads').length).toBeGreaterThanOrEqual(1)
    })

    it('renders labor table when labor items are present', () => {
      const props = {
        ...DEFAULT_PROPS,
        record: {
          ...BASE_RECORD,
          laborItems: [{ description: 'Brake Replacement', hours: 1.5, rate: 90, total: 135 }],
        },
      }
      renderView(props)
      expect(screen.getAllByText('Labor').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Brake Replacement').length).toBeGreaterThanOrEqual(1)
    })

    it('renders terms of sale link when termsOfSaleUrl is provided', () => {
      renderView({ ...DEFAULT_PROPS, termsOfSaleUrl: 'https://example.com/terms' })
      const link = screen.getByRole('link', { name: /terms of sale/i })
      expect(link).toHaveAttribute('href', 'https://example.com/terms')
    })

    it('does not render terms of sale link when not provided', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.queryByRole('link', { name: /terms of sale/i })).not.toBeInTheDocument()
    })
  })

  describe('payment section', () => {
    it('shows payment section when balance is due and providers are enabled', () => {
      const props = {
        ...DEFAULT_PROPS,
        enabledProviders: ['stripe'],
      }
      renderView(props)
      expect(screen.getByText('Balance Due')).toBeInTheDocument()
    })

    it('hides payment provider buttons when invoice is manually paid', () => {
      const props = {
        ...DEFAULT_PROPS,
        enabledProviders: ['stripe'],
        record: { ...BASE_RECORD, manuallyPaid: true },
      }
      renderView(props)
      // Payment provider buttons should not render when balance is zero
      expect(screen.queryByRole('button', { name: /pay with stripe/i })).not.toBeInTheDocument()
    })

    it('hides payment provider buttons when balance is zero from payments', () => {
      const props = {
        ...DEFAULT_PROPS,
        enabledProviders: ['stripe'],
        record: {
          ...BASE_RECORD,
          payments: [{ amount: 200, date: new Date(), method: 'card' }],
        },
      }
      renderView(props)
      expect(screen.queryByRole('button', { name: /pay with stripe/i })).not.toBeInTheDocument()
    })

    it('asks for nothing more once instalments add up to the total', () => {
      // 90.09 + 210.20 is 300.28999999999996 in binary.
      const props = {
        ...DEFAULT_PROPS,
        enabledProviders: ['stripe'],
        record: {
          ...BASE_RECORD,
          subtotal: 300.29,
          totalAmount: 300.29,
          payments: [
            { amount: 90.09, date: new Date(), method: 'card' },
            { amount: 210.2, date: new Date(), method: 'card' },
          ],
        },
      }
      renderView(props)
      expect(screen.queryByRole('button', { name: /pay with stripe/i })).not.toBeInTheDocument()
      expect(screen.getAllByText('PAID IN FULL').length).toBeGreaterThanOrEqual(1)
      expect(screen.queryByText('Amount Due')).not.toBeInTheDocument()
    })

    it('shows Stripe pay button when stripe provider is enabled', () => {
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      expect(screen.getByRole('button', { name: /pay with stripe/i })).toBeInTheDocument()
    })

    it('shows Vipps pay button when vipps provider is enabled', () => {
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['vipps'] })
      expect(screen.getByRole('button', { name: /pay with vipps/i })).toBeInTheDocument()
    })

    it('shows PayPal pay button when paypal provider is enabled', () => {
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['paypal'] })
      expect(screen.getByRole('button', { name: /pay with paypal/i })).toBeInTheDocument()
    })

    it('shows Paystack pay button when paystack provider is enabled', () => {
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['paystack'] })
      expect(screen.getByRole('button', { name: /pay with paystack/i })).toBeInTheDocument()
    })

    it('shows the cards each vendor takes under its button, and none for Vipps', () => {
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe', 'vipps'] })
      expect(screen.getByTitle('Visa')).toBeInTheDocument()
      expect(screen.getByTitle('Mastercard')).toBeInTheDocument()
      expect(screen.getByTitle('American Express')).toBeInTheDocument()
      // The button still reads as the whole sentence, mark and all.
      expect(screen.getByRole('button', { name: /pay with vipps/i })).toBeInTheDocument()
    })

    it('shows Full amount and Partial payment toggle buttons', () => {
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      expect(screen.getByRole('button', { name: /full amount/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /partial payment/i })).toBeInTheDocument()
    })

    it('shows amount input when Partial payment is selected', async () => {
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      await userEvent.click(screen.getByRole('button', { name: /partial payment/i }))
      expect(screen.getByLabelText(/enter amount/i)).toBeInTheDocument()
    })

    it('hides amount input when Full amount is re-selected', async () => {
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      await userEvent.click(screen.getByRole('button', { name: /partial payment/i }))
      expect(screen.getByLabelText(/enter amount/i)).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: /full amount/i }))
      expect(screen.queryByLabelText(/enter amount/i)).not.toBeInTheDocument()
    })

    it('shows validation error when amount is invalid', async () => {
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      await userEvent.click(screen.getByRole('button', { name: /partial payment/i }))
      const input = screen.getByLabelText(/enter amount/i)
      // Use fireEvent for number inputs to avoid userEvent quirks with controlled inputs
      fireEvent.change(input, { target: { value: '0' } })
      await userEvent.click(screen.getByRole('button', { name: /pay with stripe/i }))
      await waitFor(() => {
        expect(screen.getByText(/valid amount/i)).toBeInTheDocument()
      })
    })

    it('calls checkout endpoint when pay button is clicked', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ redirectUrl: 'https://stripe.com/pay' }),
      })
      vi.stubGlobal('location', {
        search: '',
        pathname: '/share/invoice/org-1/tok-xyz',
        href: 'http://localhost/share/invoice/org-1/tok-xyz',
        assign: vi.fn(),
      })
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      await userEvent.click(screen.getByRole('button', { name: /pay with stripe/i }))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          '/api/public/share/invoice/org-1/tok-xyz/checkout',
          expect.objectContaining({ method: 'POST' })
        )
        const call = mockFetch.mock.calls.find(
          (c: unknown[]) => c[0] === '/api/public/share/invoice/org-1/tok-xyz/checkout'
        )
        const body = JSON.parse(call![1].body)
        expect(body.provider).toBe('stripe')
        expect(body.amount).toBe(200)
      })
    })

    it('shows payment error when checkout fails', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ error: 'Provider unavailable' }),
      })
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      await userEvent.click(screen.getByRole('button', { name: /pay with stripe/i }))

      // One line in the customer's language, never the server's own words.
      expect(await screen.findByRole('alert')).toHaveTextContent(messages.errorCheckoutFailed)
      expect(screen.queryByText('Provider unavailable')).not.toBeInTheDocument()
      expect(refresh).not.toHaveBeenCalled()
    })

    it('shows payment success banner after verifying payment from URL params', async () => {
      vi.stubGlobal('location', {
        search: '?session_id=stripe-session-123',
        pathname: '/share/invoice/org-1/tok-xyz',
        href: 'http://localhost/share/invoice/org-1/tok-xyz?session_id=stripe-session-123',
      })
      vi.stubGlobal('history', { replaceState: vi.fn() })
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ verified: true, amount: 200 }),
      })
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })

      await waitFor(() => {
        expect(screen.getByText(/payment received/i)).toBeInTheDocument()
      })
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/public/share/invoice/org-1/tok-xyz/verify',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"provider":"stripe"'),
        })
      )
    })

    it('verifies Vipps payment from reference URL param', async () => {
      vi.stubGlobal('location', {
        search: '?reference=vipps-ref-456',
        pathname: '/share/invoice/org-1/tok-xyz',
        href: 'http://localhost/share/invoice/org-1/tok-xyz?reference=vipps-ref-456',
      })
      vi.stubGlobal('history', { replaceState: vi.fn() })
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ verified: true, amount: 200 }),
      })
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['vipps'] })

      await waitFor(() => {
        const call = mockFetch.mock.calls.find(
          (c: unknown[]) => c[0] === '/api/public/share/invoice/org-1/tok-xyz/verify'
        )
        expect(call).toBeTruthy()
        const body = JSON.parse(call![1].body)
        expect(body.provider).toBe('vipps')
        expect(body.externalId).toBe('vipps-ref-456')
      })
    })

    it('verifies a Paystack payment when the customer comes back from Paystack', async () => {
      // Paystack appends trxref and reference to the return address, which
      // is the name Vipps uses too; the marker says whose it is.
      const search = '?paystack=return&trxref=inv-sr-1&reference=inv-sr-1'
      vi.stubGlobal('location', {
        search,
        pathname: '/share/invoice/org-1/tok-xyz',
        href: `http://localhost/share/invoice/org-1/tok-xyz${search}`,
      })
      vi.stubGlobal('history', { replaceState: vi.fn() })
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ verified: true, amount: 200 }),
      })
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['paystack', 'vipps'] })

      await waitFor(() => {
        expect(screen.getByText(/payment received/i)).toBeInTheDocument()
      })
      const call = mockFetch.mock.calls.find(
        (c: unknown[]) => c[0] === '/api/public/share/invoice/org-1/tok-xyz/verify'
      )
      expect(JSON.parse(call![1].body)).toEqual({ provider: 'paystack', externalId: 'inv-sr-1' })
    })

    it('reads the page again once a payment is in, so the balance is the new one', async () => {
      vi.stubGlobal('location', {
        search: '?session_id=stripe-session-123',
        pathname: '/share/invoice/org-1/tok-xyz',
        href: 'http://localhost/share/invoice/org-1/tok-xyz?session_id=stripe-session-123',
      })
      vi.stubGlobal('history', { replaceState: vi.fn() })
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ verified: true, amount: 50 }),
      })
      const { rerender } = renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      await waitFor(() => expect(refresh).toHaveBeenCalled())

      const paid = {
        ...DEFAULT_PROPS,
        enabledProviders: ['stripe'],
        record: { ...BASE_RECORD, payments: [{ amount: 50, date: new Date(), method: 'card' }] },
      }
      rerender(<InvoiceView {...(paid as any)} spec={sheetOf(paid)} />)
      // What is left can be paid straight away, and is what the button asks for.
      expect(screen.getByTestId('invoice-balance')).toHaveTextContent('$150.00')
      expect(screen.getByRole('button', { name: /pay with stripe.*150\.00/i })).toBeInTheDocument()
    })

    it('warns against paying twice when the payment cannot be confirmed', async () => {
      vi.stubGlobal('location', {
        search: '?session_id=stripe-session-123',
        pathname: '/share/invoice/org-1/tok-xyz',
        href: 'http://localhost/share/invoice/org-1/tok-xyz?session_id=stripe-session-123',
      })
      vi.stubGlobal('history', { replaceState: vi.fn() })
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ verified: false }),
      })
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      expect(await screen.findByRole('alert')).toHaveTextContent(messages.unconfirmedTitle)

      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ verified: true, amount: 200 }),
      })
      await userEvent.click(screen.getByRole('button', { name: messages.checkAgain }))
      expect(await screen.findByText(/payment received/i)).toBeInTheDocument()
      expect(screen.queryByText(messages.unconfirmedTitle)).not.toBeInTheDocument()
    })

    it('reads the page again when the invoice changed while it stood open', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 400,
        json: () =>
          Promise.resolve({ error: 'Amount must be between 0.01 and 90.00', code: 'changed' }),
      })
      renderView({ ...DEFAULT_PROPS, enabledProviders: ['stripe'] })
      await userEvent.click(screen.getByRole('button', { name: /pay with stripe/i }))
      expect(await screen.findByText(messages.errorInvoiceChanged)).toBeInTheDocument()
      expect(screen.queryByText(/must be between/i)).not.toBeInTheDocument()
      expect(refresh).toHaveBeenCalled()
    })

    it('says what is owed and by when, also without online payment', () => {
      renderView({ ...DEFAULT_PROPS, dueDate: '24 March 2024' })
      const balance = screen.getByTestId('invoice-balance')
      expect(balance).toHaveTextContent('$200.00')
      expect(balance).toHaveTextContent('24 March 2024')
      expect(screen.queryByRole('button', { name: /partial payment/i })).not.toBeInTheDocument()
      expect(screen.queryByTestId('invoice-paid')).not.toBeInTheDocument()
    })

    it('says a settled invoice is paid, and asks a cancelled one for nothing', () => {
      const { unmount } = renderView({
        ...DEFAULT_PROPS,
        record: { ...BASE_RECORD, manuallyPaid: true },
      })
      expect(screen.getByTestId('invoice-paid')).toHaveTextContent(messages.paidTitle)
      expect(screen.queryByTestId('invoice-balance')).not.toBeInTheDocument()
      unmount()

      renderView({
        ...DEFAULT_PROPS,
        enabledProviders: ['stripe'],
        record: { ...BASE_RECORD, cancelled: true },
      })
      expect(screen.queryByTestId('invoice-balance')).not.toBeInTheDocument()
      expect(screen.queryByTestId('invoice-paid')).not.toBeInTheDocument()
    })

    it('shows PAID IN FULL when balance is zero', () => {
      const props = {
        ...DEFAULT_PROPS,
        record: {
          ...BASE_RECORD,
          payments: [{ amount: 200, date: new Date(), method: 'card' }],
        },
      }
      renderView(props)
      expect(screen.getAllByText('PAID IN FULL').length).toBeGreaterThanOrEqual(1)
    })
  })

  describe('service images', () => {
    const IMAGE_ATTACHMENT = {
      id: 'att-1',
      fileName: 'service-photo.jpg',
      fileUrl: '/api/public/files/tok-xyz/services/service-photo.jpg',
      fileType: 'image/jpeg',
      fileSize: 50000,
      category: 'services',
      description: 'Before photo',
    }

    it('renders image thumbnails when image attachments are present', () => {
      const props = {
        ...DEFAULT_PROPS,
        record: { ...BASE_RECORD, attachments: [IMAGE_ATTACHMENT] },
      }
      renderView(props)
      expect(screen.getByText(/service images/i)).toBeInTheDocument()
      expect(screen.getByAltText('Before photo')).toBeInTheDocument()
    })

    it('opens carousel when image thumbnail is clicked', async () => {
      const props = {
        ...DEFAULT_PROPS,
        record: { ...BASE_RECORD, attachments: [IMAGE_ATTACHMENT] },
      }
      renderView(props)
      const thumbnail = screen.getByAltText('Before photo')
      await userEvent.click(thumbnail.closest('button')!)
      // Carousel is shown (image is in a fullscreen modal)
      expect(screen.getAllByAltText('Before photo').length).toBeGreaterThan(1)
    })

    it('closes carousel when X button is clicked', async () => {
      const props = {
        ...DEFAULT_PROPS,
        record: { ...BASE_RECORD, attachments: [IMAGE_ATTACHMENT] },
      }
      renderView(props)
      await userEvent.click(screen.getByAltText('Before photo').closest('button')!)
      const closeBtn = screen.getByRole('button', { name: 'Close image viewer' })
      await userEvent.click(closeBtn)
      // After closing, only one image remains (the thumbnail)
      expect(screen.getAllByAltText('Before photo').length).toBe(1)
    })

    it('deduplicates images with the same filename', () => {
      const duplicate = { ...IMAGE_ATTACHMENT, id: 'att-2' }
      const props = {
        ...DEFAULT_PROPS,
        record: { ...BASE_RECORD, attachments: [IMAGE_ATTACHMENT, duplicate] },
      }
      renderView(props)
      // Should show "1" in the title, not "2"
      expect(screen.getByText(/service images \(1\)/i)).toBeInTheDocument()
    })

    it('shows every photo of a phone that calls them all the same', () => {
      const photo = (id: string) => ({
        ...IMAGE_ATTACHMENT,
        id,
        fileName: 'image.jpg',
        fileUrl: `/api/public/files/tok-xyz/services/${id}.jpg`,
      })
      renderView({
        ...DEFAULT_PROPS,
        record: { ...BASE_RECORD, attachments: [photo('front'), photo('rear')] },
      })
      expect(screen.getByText(/service images \(2\)/i)).toBeInTheDocument()
    })
  })

  describe('diagnostic reports', () => {
    it('renders PDF attachment as a downloadable link', () => {
      const pdfAttachment = {
        id: 'att-pdf',
        fileName: 'diagnostic.pdf',
        fileUrl: '/api/public/files/tok-xyz/services/diagnostic.pdf',
        fileType: 'application/pdf',
        fileSize: 20000,
        category: 'services',
        description: null,
      }
      const props = {
        ...DEFAULT_PROPS,
        record: { ...BASE_RECORD, attachments: [pdfAttachment] },
      }
      renderView(props)
      expect(screen.getByText(/diagnostic reports/i)).toBeInTheDocument()
      const link = screen.getByRole('link', { name: /diagnostic.pdf/i })
      expect(link).toHaveAttribute('download', 'diagnostic.pdf')
    })
  })

  it('lists a video once, not among the reports as well', () => {
    const { container } = renderView({
      ...DEFAULT_PROPS,
      record: {
        ...BASE_RECORD,
        attachments: [
          {
            id: 'att-v',
            fileName: 'noise.mp4',
            fileUrl: '/api/public/files/tok-xyz/services/noise.mp4',
            fileType: 'video/mp4',
            fileSize: 20000,
            category: 'services',
            description: null,
          },
        ],
      },
    })
    expect(container.querySelectorAll('video')).toHaveLength(1)
    expect(screen.queryByText(/diagnostic reports/i)).not.toBeInTheDocument()
  })

  describe('counting views', () => {
    const counted = () =>
      mockFetch.mock.calls.some((c: unknown[]) => c[0] === '/api/public/track-view')

    it("counts the customer's visit, not the workshop's own look", () => {
      mockFetch.mockResolvedValue({ ok: true })
      const { unmount } = renderView({ ...DEFAULT_PROPS, countView: false })
      expect(counted()).toBe(false)
      unmount()
      renderView(DEFAULT_PROPS)
      expect(counted()).toBe(true)
    })
  })

  describe('Download PDF', () => {
    it('says so when the PDF cannot be made', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /download pdf/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent(messages.pdfFailed)
    })

    it('fetches the PDF from the correct API URL', async () => {
      const mockBlob = new Blob(['pdf'], { type: 'application/pdf' })
      mockFetch.mockResolvedValue({ ok: true, blob: () => Promise.resolve(mockBlob) })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /download pdf/i }))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith('/api/public/share/invoice/org-1/tok-xyz/pdf')
      })
    })
  })

  // -------------------------------------------------------------------------
  // Universal display: net per-line, separate tax line, gross total — both modes.
  // -------------------------------------------------------------------------
  describe('universal tax display (inclusive mode)', () => {
    it('renders the same totals for an exclusive and an equivalent inclusive record', () => {
      // Exclusive: 100 net + 25 tax = 125 total
      const exclusiveProps = {
        ...DEFAULT_PROPS,
        record: {
          ...BASE_RECORD,
          taxRate: 25,
          taxInclusive: false,
          partItems: [
            { partNumber: 'BP-001', name: 'Brake Pad', quantity: 1, unitPrice: 100, total: 100 },
          ],
          subtotal: 100,
          taxAmount: 25,
          totalAmount: 125,
          cost: 125,
        },
      }
      const { unmount } = renderView(exclusiveProps)
      // Exclusive shows the net unit price (100) and the tax amount (25)
      expect(screen.getAllByText(/100\.00/).length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText(/25\.00/).length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText(/125\.00/).length).toBeGreaterThanOrEqual(1)
      unmount()

      // Inclusive equivalent: stored gross 125, displays the same way after back-calc
      const inclusiveProps = {
        ...DEFAULT_PROPS,
        record: {
          ...BASE_RECORD,
          taxRate: 25,
          taxInclusive: true,
          partItems: [
            // Stored gross: 125
            { partNumber: 'BP-001', name: 'Brake Pad', quantity: 1, unitPrice: 125, total: 125 },
          ],
          subtotal: 125,
          taxAmount: 25,
          totalAmount: 125,
          cost: 125,
        },
      }
      renderView(inclusiveProps)
      // The display back-calculates the line item to net 100, and shows the same tax 25 + total 125
      expect(screen.getAllByText(/100\.00/).length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText(/25\.00/).length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText(/125\.00/).length).toBeGreaterThanOrEqual(1)
    })

    it('does not render the tax line when taxRate is 0', () => {
      const props = {
        ...DEFAULT_PROPS,
        record: {
          ...BASE_RECORD,
          taxRate: 0,
          taxInclusive: false,
          partItems: [{ partNumber: 'P', name: 'Part', quantity: 1, unitPrice: 100, total: 100 }],
          subtotal: 100,
          taxAmount: 0,
          totalAmount: 100,
          cost: 100,
        },
      }
      renderView(props)
      expect(screen.queryByText(/Tax \(\d/)).toBeNull()
    })
  })
})
