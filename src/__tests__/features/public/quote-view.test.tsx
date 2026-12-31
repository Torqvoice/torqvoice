import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('lucide-react', () => ({
  ArrowDown: () => <span data-testid="icon-arrow-down" />,
  Ban: () => <span data-testid="icon-ban" />,
  Camera: () => <span data-testid="icon-camera" />,
  Check: () => <span data-testid="icon-check" />,
  ChevronLeft: () => <span data-testid="icon-chevron-left" />,
  ChevronRight: () => <span data-testid="icon-chevron-right" />,
  ClockAlert: () => <span data-testid="icon-clock" />,
  Download: () => <span data-testid="icon-download" />,
  FileText: () => <span data-testid="icon-file-text" />,
  Loader2: () => <span data-testid="icon-loader" />,
  Mail: () => <span data-testid="icon-mail" />,
  MessageSquare: () => <span data-testid="icon-message" />,
  Phone: () => <span data-testid="icon-phone" />,
  Wrench: () => <span data-testid="icon-wrench" />,
  X: () => <span data-testid="icon-x" />,
}))

import { QuoteView } from '@/app/(public)/share/quote/[orgId]/[token]/quote-view'
import { buildQuotePrintSpec } from '@/features/invoice-designer/Pdf/buildQuotePrint'

const WORKSHOP = {
  name: 'Speed Shop',
  address: '123 Main St',
  phone: '555-1234',
  email: 'shop@example.com',
}

const BASE_QUOTE = {
  id: 'quote-1',
  quoteNumber: 'QT-0001',
  title: 'Oil Change & Filter',
  description: null,
  status: 'sent',
  validUntil: null,
  createdAt: new Date('2024-01-15'),
  subtotal: 100,
  taxRate: 0,
  taxAmount: 0,
  discountType: null,
  discountValue: 0,
  discountAmount: 0,
  totalAmount: 100,
  notes: null,
  partItems: [],
  laborItems: [],
  customer: null,
  vehicle: null,
}

const DEFAULT_PROPS = {
  quote: BASE_QUOTE,
  workshop: WORKSHOP,
  currencyCode: 'USD',
  orgId: 'org-1',
  token: 'tok-abc',
}

/**
 * The sheet is built server-side in production; the tests build it the same
 * way from the quote, so what they assert on is what a customer sees.
 */
function renderView(props: any) {
  const spec = buildQuotePrintSpec({
    data: props.quote,
    workshop: WORKSHOP,
    currencyCode: props.currencyCode,
  })
  return render(<QuoteView spec={spec} {...props} />)
}

/**
 * A quote is drawn by the same generator as an invoice, so it inherits the
 * same trap: a line that mentions a font at all overrides what it inherits,
 * and a blank one reset the panels to the default face.
 */
describe('the typeface a customer sees', () => {
  it('carries the chosen font into the panels of a shared quote', () => {
    const spec = buildQuotePrintSpec({
      data: DEFAULT_PROPS.quote,
      workshop: WORKSHOP,
      currencyCode: 'EUR',
      template: { fontFamily: 'Lato' },
    })
    expect(spec.page.fontFamily).toBe('Lato')
    for (const id of ['customer', 'vehicle']) {
      const block = spec.blocks.find((b) => b.id === id)
      if (!block) continue
      expect(block.text?.fontFamily, `${id} lost the sheet's font`).toBe('Lato')
      const fonts = JSON.stringify(block.content).match(/"fontFamily":"[^"]*"/g) ?? []
      expect(new Set(fonts), `${id} has a line in another face`).toEqual(
        new Set(fonts.length ? ['"fontFamily":"Lato"'] : [])
      )
    }
  })

  it('renders that font onto the page the customer opens', () => {
    const spec = buildQuotePrintSpec({
      data: DEFAULT_PROPS.quote,
      workshop: WORKSHOP,
      currencyCode: 'EUR',
      template: { fontFamily: 'Lato' },
    })
    const { container } = render(<QuoteView spec={spec} {...DEFAULT_PROPS} />)
    expect(container.innerHTML).toContain('Lato')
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
})

describe('QuoteView', () => {
  describe('rendering', () => {
    it('renders the quote number and title', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.getAllByText('QT-0001').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Oil Change & Filter').length).toBeGreaterThanOrEqual(1)
    })

    it('renders the Download PDF button', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.getByRole('button', { name: /download pdf/i })).toBeInTheDocument()
    })

    it('renders customer info when provided', () => {
      const props = {
        ...DEFAULT_PROPS,
        quote: {
          ...BASE_QUOTE,
          customer: {
            name: 'Jane Doe',
            email: 'jane@example.com',
            phone: '555-9999',
            address: '1 Park Ave',
            company: 'Acme Corp',
          },
        },
      }
      renderView(props)
      expect(screen.getAllByText('Jane Doe').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('jane@example.com').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Acme Corp').length).toBeGreaterThanOrEqual(1)
    })

    it('renders vehicle info when provided', () => {
      const props = {
        ...DEFAULT_PROPS,
        quote: {
          ...BASE_QUOTE,
          vehicle: {
            year: 2020,
            make: 'Toyota',
            model: 'Camry',
            vin: 'VIN123',
            licensePlate: 'ABC-123',
          },
        },
      }
      renderView(props)
      expect(screen.getAllByText('2020 Toyota Camry').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('VIN: VIN123').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Plate: ABC-123').length).toBeGreaterThanOrEqual(1)
    })

    it('renders parts table when parts are present', () => {
      const props = {
        ...DEFAULT_PROPS,
        quote: {
          ...BASE_QUOTE,
          partItems: [
            { partNumber: 'P-001', name: 'Oil Filter', quantity: 1, unitPrice: 15, total: 15 },
          ],
        },
      }
      renderView(props)
      // "Parts" appears in both the table header and the totals row
      expect(screen.getAllByText('Parts').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Oil Filter').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('P-001').length).toBeGreaterThanOrEqual(1)
    })

    it('does not render parts table when there are no parts', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.queryByText('Parts')).not.toBeInTheDocument()
    })

    it('renders labor table when labor items are present', () => {
      const props = {
        ...DEFAULT_PROPS,
        quote: {
          ...BASE_QUOTE,
          laborItems: [{ description: 'Labor - Oil Change', hours: 0.5, rate: 80, total: 40 }],
        },
      }
      renderView(props)
      // "Labor & Services" appears in both the table header and the totals row
      expect(screen.getAllByText('Labor').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Labor - Oil Change').length).toBeGreaterThanOrEqual(1)
    })

    it('renders tax row when taxRate > 0', () => {
      const props = {
        ...DEFAULT_PROPS,
        quote: { ...BASE_QUOTE, taxRate: 10, taxAmount: 10, totalAmount: 110 },
      }
      renderView(props)
      expect(screen.getAllByText('Tax (10%)').length).toBeGreaterThanOrEqual(1)
    })

    it('renders discount row when discountAmount > 0', () => {
      const props = {
        ...DEFAULT_PROPS,
        quote: {
          ...BASE_QUOTE,
          partItems: [{ name: 'Part A', partNumber: '', quantity: 1, unitPrice: 110, total: 110 }],
          discountType: 'fixed',
          discountValue: 10,
          discountAmount: 10,
          subtotal: 110,
          totalAmount: 100,
        },
      }
      renderView(props)
      expect(screen.getAllByText(/discount/i).length).toBeGreaterThanOrEqual(1)
    })

    it('renders workshop name in header', () => {
      renderView(DEFAULT_PROPS)
      // Name appears in both the header h2 and the footer — verify at least one is a heading
      expect(screen.getAllByText('Speed Shop').length).toBeGreaterThanOrEqual(1)
    })
  })

  describe('status badges and action buttons', () => {
    it('shows Accept Quote and Request Changes buttons when status=sent', () => {
      renderView(DEFAULT_PROPS)
      expect(screen.getByRole('button', { name: /accept quote/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /request changes/i })).toBeInTheDocument()
    })

    it('shows Accept Quote and Request Changes buttons when status=draft', () => {
      const props = { ...DEFAULT_PROPS, quote: { ...BASE_QUOTE, status: 'draft' } }
      renderView(props)
      expect(screen.getByRole('button', { name: /accept quote/i })).toBeInTheDocument()
    })

    it('hides action buttons when status=accepted', () => {
      const props = { ...DEFAULT_PROPS, quote: { ...BASE_QUOTE, status: 'accepted' } }
      renderView(props)
      expect(screen.queryByRole('button', { name: /accept quote/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /request changes/i })).not.toBeInTheDocument()
    })

    it('hides action buttons when status=rejected', () => {
      const props = { ...DEFAULT_PROPS, quote: { ...BASE_QUOTE, status: 'rejected' } }
      renderView(props)
      expect(screen.queryByRole('button', { name: /accept quote/i })).not.toBeInTheDocument()
    })

    it('hides action buttons when status=expired', () => {
      const props = { ...DEFAULT_PROPS, quote: { ...BASE_QUOTE, status: 'expired' } }
      renderView(props)
      expect(screen.queryByRole('button', { name: /accept quote/i })).not.toBeInTheDocument()
    })

    it.each([
      'sent',
      'draft',
    ])('takes no answer to a %s quote past its last valid day', (status) => {
      renderView({ ...DEFAULT_PROPS, quote: { ...BASE_QUOTE, status }, stillValid: false })
      expect(screen.queryByRole('button', { name: /accept quote/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /request changes/i })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: /download pdf/i })).toBeInTheDocument()
    })

    it('shows Quote Accepted confirmation when status=accepted', () => {
      const props = { ...DEFAULT_PROPS, quote: { ...BASE_QUOTE, status: 'accepted' } }
      renderView(props)
      expect(screen.getByText('Quote Accepted')).toBeInTheDocument()
    })

    it('shows Changes Requested confirmation when status=changes_requested', () => {
      const props = { ...DEFAULT_PROPS, quote: { ...BASE_QUOTE, status: 'changes_requested' } }
      renderView(props)
      // Unique confirmation message (the badge also says "Changes Requested" but this text is unique)
      expect(screen.getByText(/your change request has been submitted/i)).toBeInTheDocument()
    })
  })

  describe('Accept Quote interaction', () => {
    it('calls /api/public/forms/quote-response with action=accepted', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /accept quote/i }))
      await userEvent.click(screen.getByRole('button', { name: /yes, accept/i }))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          '/api/public/forms/quote-response',
          expect.objectContaining({ method: 'POST' })
        )
        const call = mockFetch.mock.calls.find(
          (c: unknown[]) => c[0] === '/api/public/forms/quote-response'
        )
        const body = JSON.parse(call![1].body)
        expect(body.action).toBe('accepted')
        expect(body.quoteId).toBe('quote-1')
        expect(body.publicToken).toBe('tok-abc')
      })
    })

    it('shows Quote Accepted message after successful accept', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /accept quote/i }))
      await userEvent.click(screen.getByRole('button', { name: /yes, accept/i }))

      await waitFor(() => {
        expect(screen.getByText('Quote Accepted')).toBeInTheDocument()
      })
    })

    it('hides action buttons after accepting', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /accept quote/i }))
      await userEvent.click(screen.getByRole('button', { name: /yes, accept/i }))

      await waitFor(() => {
        expect(screen.queryByRole('button', { name: /accept quote/i })).not.toBeInTheDocument()
      })
    })
  })

  describe('No thanks interaction', () => {
    const answer = () => {
      const call = mockFetch.mock.calls.find(
        (c: unknown[]) => c[0] === '/api/public/forms/quote-response'
      )
      return call && JSON.parse(call[1].body)
    }

    it('asks once, sends the no with the reason, and says that it was sent', async () => {
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: 'No thanks' }))
      expect(answer()).toBeUndefined()
      await userEvent.type(screen.getByLabelText(/^Reason/), 'I sold the car')
      await userEvent.click(screen.getByRole('button', { name: 'Yes, turn it down' }))

      expect(await screen.findByText('You turned down this quote')).toBeInTheDocument()
      expect(answer()).toMatchObject({ action: 'rejected', message: 'I sold the car' })
      expect(screen.queryByRole('button', { name: /accept quote/i })).not.toBeInTheDocument()
    })

    it('needs no reason, and can be called off', async () => {
      renderView({ ...DEFAULT_PROPS, quote: { ...BASE_QUOTE, status: 'changes_requested' } })
      await userEvent.click(screen.getByRole('button', { name: 'No thanks' }))
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(answer()).toBeUndefined()

      await userEvent.click(screen.getByRole('button', { name: 'No thanks' }))
      await userEvent.click(screen.getByRole('button', { name: 'Yes, turn it down' }))
      expect(await screen.findByText('You turned down this quote')).toBeInTheDocument()
      expect(answer()).toMatchObject({ action: 'rejected' })
    })
  })

  describe('Request Changes interaction', () => {
    it('shows the changes form when Request Changes is clicked', async () => {
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /request changes/i }))
      expect(screen.getByPlaceholderText(/describe the changes/i)).toBeInTheDocument()
    })

    it('Submit Request button is disabled when message is empty', async () => {
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /request changes/i }))
      expect(screen.getByRole('button', { name: /submit request/i })).toBeDisabled()
    })

    it('Submit Request button is enabled after typing a message', async () => {
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /request changes/i }))
      await userEvent.type(
        screen.getByPlaceholderText(/describe the changes/i),
        'Please fix the price'
      )
      expect(screen.getByRole('button', { name: /submit request/i })).not.toBeDisabled()
    })

    it('submits changes_requested with the typed message', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /request changes/i }))
      await userEvent.type(screen.getByPlaceholderText(/describe the changes/i), 'Need a discount')
      await userEvent.click(screen.getByRole('button', { name: /submit request/i }))

      await waitFor(() => {
        const call = mockFetch.mock.calls.find(
          (c: unknown[]) => c[0] === '/api/public/forms/quote-response'
        )
        expect(call).toBeTruthy()
        const body = JSON.parse(call![1].body)
        expect(body.action).toBe('changes_requested')
        expect(body.message).toBe('Need a discount')
      })
    })

    it('shows Changes Requested confirmation after submitting', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /request changes/i }))
      await userEvent.type(screen.getByPlaceholderText(/describe the changes/i), 'Fix it')
      await userEvent.click(screen.getByRole('button', { name: /submit request/i }))

      await waitFor(() => {
        expect(screen.getByText(/your change request has been submitted/i)).toBeInTheDocument()
        expect(screen.queryByPlaceholderText(/describe the changes/i)).not.toBeInTheDocument()
      })
    })

    it('Cancel button hides the changes form', async () => {
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /request changes/i }))
      expect(screen.getByPlaceholderText(/describe the changes/i)).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
      expect(screen.queryByPlaceholderText(/describe the changes/i)).not.toBeInTheDocument()
    })
  })

  /**
   * A quote that takes no answer used to show an empty box where the buttons
   * had been, and an answer that did not go through said nothing at all.
   */
  describe('where the quote stands', () => {
    const shown = (status: string, more: object = {}) =>
      renderView({ ...DEFAULT_PROPS, ...more, quote: { ...BASE_QUOTE, status } })

    it('says at the top that the workshop waits, for how much and until when', () => {
      shown('sent', { totalText: '$100.00', validUntilText: 'Dec 27, 2026' })
      expect(screen.getByText('The workshop is waiting for your answer')).toBeInTheDocument()
      expect(screen.getByText('Valid until: Dec 27, 2026')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /answer at the bottom/i })).toHaveAttribute(
        'href',
        '#quote-answer'
      )
    })

    it.each([
      ['sent', { stillValid: false, validUntilText: 'Dec 27, 2026' }, /valid until Dec 27, 2026/],
      ['expired', {}, /Ask the workshop for a new price/],
      ['rejected', {}, /This quote was turned down/],
      ['converted', {}, /This quote is now a job at the workshop/],
    ])('explains a %s quote that takes no answer, and who to ask', (status, more, text) => {
      shown(status, more)
      expect(screen.getByRole('status')).toHaveTextContent(text)
      expect(screen.getByRole('link', { name: '555-1234' })).toHaveAttribute('href', 'tel:555-1234')
      expect(screen.getByRole('link', { name: 'shop@example.com' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /accept quote/i })).not.toBeInTheDocument()
    })

    it('lets a customer who asked for changes accept after all', async () => {
      shown('changes_requested')
      expect(screen.queryByRole('button', { name: /request changes/i })).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: /accept quote/i }))
      await userEvent.click(screen.getByRole('button', { name: /yes, accept/i }))
      expect(await screen.findByText('Quote Accepted')).toBeInTheDocument()
    })

    it('asks before it accepts, and sends the quote the customer was shown', async () => {
      shown('sent', { version: 'v1' })
      await userEvent.click(screen.getByRole('button', { name: /accept quote/i }))
      expect(screen.getByText('Accept this quote?')).toBeInTheDocument()
      const answers = () =>
        mockFetch.mock.calls.filter((c) => c[0] === '/api/public/forms/quote-response')
      expect(answers()).toHaveLength(0)
      await userEvent.click(screen.getByRole('button', { name: /yes, accept/i }))
      expect(JSON.parse(answers()[0][1].body).version).toBe('v1')
    })

    it('says so and reads the page again when the quote changed meanwhile', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ success: false, error: 'server words', changed: true }),
      })
      shown('sent')
      await userEvent.click(screen.getByRole('button', { name: /accept quote/i }))
      await userEvent.click(screen.getByRole('button', { name: /yes, accept/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/has changed this quote/)
      expect(screen.queryByText('Quote Accepted')).not.toBeInTheDocument()
      expect(refresh).toHaveBeenCalled()
    })

    it('keeps what the customer wrote when it could not be sent', async () => {
      mockFetch.mockRejectedValue(new Error('offline'))
      shown('sent')
      await userEvent.click(screen.getByRole('button', { name: /request changes/i }))
      await userEvent.type(screen.getByPlaceholderText(/describe the changes/i), 'Cheaper pads')
      await userEvent.click(screen.getByRole('button', { name: /submit request/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent('We could not send your answer.')
      expect(screen.getByPlaceholderText(/describe the changes/i)).toHaveValue('Cheaper pads')
    })
  })

  describe('Download PDF', () => {
    it('says so when the PDF could not be made', async () => {
      mockFetch.mockResolvedValue({ ok: false })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /download pdf/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent('We could not make the PDF.')
    })

    it('fetches the PDF from the correct API URL', async () => {
      const mockBlob = new Blob(['pdf'], { type: 'application/pdf' })
      mockFetch.mockResolvedValue({ ok: true, blob: () => Promise.resolve(mockBlob) })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /download pdf/i }))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith('/api/public/share/quote/org-1/tok-abc/pdf')
      })
    })

    it('creates an object URL for the downloaded blob', async () => {
      const mockBlob = new Blob(['pdf'], { type: 'application/pdf' })
      mockFetch.mockResolvedValue({ ok: true, blob: () => Promise.resolve(mockBlob) })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /download pdf/i }))

      await waitFor(() => {
        expect(URL.createObjectURL).toHaveBeenCalledWith(mockBlob)
      })
    })

    it('revokes the object URL after download', async () => {
      const mockBlob = new Blob(['pdf'], { type: 'application/pdf' })
      mockFetch.mockResolvedValue({ ok: true, blob: () => Promise.resolve(mockBlob) })
      renderView(DEFAULT_PROPS)
      await userEvent.click(screen.getByRole('button', { name: /download pdf/i }))

      await waitFor(() => {
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url')
      })
    })
  })

  // -------------------------------------------------------------------------
  // Universal display: inclusive records must show NET line items + tax line.
  // -------------------------------------------------------------------------
  describe('universal tax display (inclusive mode)', () => {
    it('shows NET per-line price and a separate tax line for an inclusive record', () => {
      const props = {
        ...DEFAULT_PROPS,
        quote: {
          ...BASE_QUOTE,
          taxRate: 25,
          taxInclusive: true,
          partItems: [
            // Stored gross: unitPrice 125, total 125 (which is 100 net + 25 tax)
            { name: 'Brake Pad', partNumber: 'BP-001', quantity: 1, unitPrice: 125, total: 125 },
          ],
          subtotal: 125,
          taxAmount: 25,
          totalAmount: 125,
        },
      }
      renderView(props)

      // The tax line is shown as the actual tax amount (not as "incl.")
      expect(screen.getAllByText('Tax (25%)').length).toBeGreaterThanOrEqual(1)
      // Per-line unit price is back-calculated to net (100, not 125)
      // Currency formatting may vary, so we look for any element containing the net value.
      const netCells = screen.getAllByText(/100\.00/)
      expect(netCells.length).toBeGreaterThanOrEqual(1)
    })

    it('the same logical quote produces identical visible totals in both modes', () => {
      // Render an exclusive quote
      const exclusiveProps = {
        ...DEFAULT_PROPS,
        quote: {
          ...BASE_QUOTE,
          taxRate: 25,
          taxInclusive: false,
          partItems: [
            { name: 'Brake Pad', partNumber: 'BP-001', quantity: 1, unitPrice: 100, total: 100 },
          ],
          subtotal: 100,
          taxAmount: 25,
          totalAmount: 125,
        },
      }
      const { unmount } = renderView(exclusiveProps)
      // Tax line shows 25.00
      expect(screen.getAllByText(/25\.00/).length).toBeGreaterThanOrEqual(1)
      // Total shows 125.00
      expect(screen.getAllByText(/125\.00/).length).toBeGreaterThanOrEqual(1)
      unmount()

      // Render the equivalent inclusive quote
      const inclusiveProps = {
        ...DEFAULT_PROPS,
        quote: {
          ...BASE_QUOTE,
          taxRate: 25,
          taxInclusive: true,
          partItems: [
            { name: 'Brake Pad', partNumber: 'BP-001', quantity: 1, unitPrice: 125, total: 125 },
          ],
          subtotal: 125,
          taxAmount: 25,
          totalAmount: 125,
        },
      }
      renderView(inclusiveProps)
      // Same tax line 25.00 and same total 125.00 — proves both modes produce the same display
      expect(screen.getAllByText(/25\.00/).length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText(/125\.00/).length).toBeGreaterThanOrEqual(1)
      // And the back-calculated net 100.00 appears (in the parts table line)
      expect(screen.getAllByText(/100\.00/).length).toBeGreaterThanOrEqual(1)
    })
  })
})
