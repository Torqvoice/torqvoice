import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// Stub every icon rather than listing them: the view pulls a different set as
// the report gains defect categories, and an exhaustive mock only breaks again.
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const Icon = () => <span data-testid="icon" />
  return new Proxy(
    { ...actual },
    {
      get: (target, prop: string) =>
        prop === '__esModule' ? true : prop in target ? Icon : undefined,
    }
  )
})

const refresh = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('@/components/ui/button', () => ({
  Button: ({
    children,
    onClick,
    disabled,
    ...props
  }: React.HTMLAttributes<HTMLButtonElement> & { disabled?: boolean; variant?: string }) => (
    <button onClick={onClick} disabled={disabled} {...props}>
      {children}
    </button>
  ),
}))

vi.mock('@/features/inspections/Components/QuoteRequestDialog', () => ({
  QuoteRequestDialog: ({
    open,
    onOpenChange,
    onSuccess,
  }: {
    open: boolean
    onOpenChange: (v: boolean) => void
    onSuccess: () => void
  }) =>
    open ? (
      <div data-testid="quote-request-dialog">
        <button onClick={onSuccess} data-testid="dialog-submit">
          Submit
        </button>
        <button onClick={() => onOpenChange(false)} data-testid="dialog-close">
          Close
        </button>
      </div>
    ) : null,
}))

import { InspectionView } from '@/app/(public)/share/inspection/[orgId]/[token]/inspection-view'
import { buildCertificatePrintSpec } from '@/features/inspections/Pdf/buildCertificatePrint'
import { getDefaultLayout } from '@/features/settings/Schema/invoiceLayoutSchema'
import { toast } from 'sonner'

const WORKSHOP = {
  name: 'Quality Auto',
  address: '5 Shop Lane',
  phone: '555-2222',
  email: 'qa@example.com',
}

const VEHICLE = {
  make: 'Ford',
  model: 'F-150',
  year: 2021,
  vin: 'FORD123',
  licensePlate: 'TR-001',
  mileage: 30000,
  customer: { name: 'Dave Owner', email: 'dave@example.com', phone: '555-3333' },
}

const PASS_ITEM = {
  id: 'item-pass',
  name: 'Oil Level',
  section: 'Engine',
  sortOrder: 1,
  condition: 'pass',
  notes: null,
  imageUrls: [],
}

const FAIL_ITEM = {
  id: 'item-fail',
  name: 'Brake Pads',
  section: 'Brakes',
  sortOrder: 2,
  condition: 'fail',
  notes: 'Worn down to 2mm',
  imageUrls: [],
}

const ATTENTION_ITEM = {
  id: 'item-attention',
  name: 'Tire Tread',
  section: 'Tires',
  sortOrder: 3,
  condition: 'attention',
  notes: null,
  imageUrls: [],
}

const BASE_INSPECTION = {
  id: 'insp-1',
  status: 'completed',
  mileage: 30000,
  notes: null,
  completedAt: new Date('2024-04-01'),
  createdAt: new Date('2024-04-01'),
  vehicle: VEHICLE,
  template: { name: 'Full Inspection' },
  items: [PASS_ITEM, FAIL_ITEM, ATTENTION_ITEM],
}

const DEFAULT_PROPS = {
  inspection: BASE_INSPECTION,
  workshop: WORKSHOP,
  logoUrl: '',
  primaryColor: '#d97706',
  showTorqvoiceBranding: false,
  publicToken: 'pub-tok-insp',
  orgId: 'org-1',
  hasExistingQuoteRequest: false,
}

let mockFetch: ReturnType<typeof vi.fn>
let mockWindowOpen: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.resetAllMocks()
  mockFetch = vi.fn()
  vi.stubGlobal('fetch', mockFetch)
  mockWindowOpen = vi.fn()
  vi.stubGlobal('open', mockWindowOpen)
})

describe('InspectionView', () => {
  describe('rendering', () => {
    it('renders the workshop name', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getByText('Quality Auto')).toBeInTheDocument()
    })

    it('renders vehicle information', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getByText('2021 Ford F-150')).toBeInTheDocument()
      expect(screen.getByText('FORD123')).toBeInTheDocument()
    })

    it('renders customer information', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getByText('Dave Owner')).toBeInTheDocument()
    })

    it('renders Vehicle Inspection heading', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getByText('Vehicle Inspection')).toBeInTheDocument()
    })
  })

  describe('summary bar', () => {
    it('shows total inspected item count', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getByText('inspected').parentElement?.textContent).toContain('3')
    })

    // Counts render as a number next to its EU defect category, in their own
    // elements, and the same category names also appear on the item badges —
    // so scope the lookup to the summary region and read the pair together.
    const countFor = (label: string) =>
      within(screen.getByRole('region', { name: 'Summary' })).getByText(label).parentElement
        ?.textContent

    it('shows correct pass count', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(countFor('No defect')).toBe('1No defect')
    })

    it('shows correct major defect count', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(countFor('Major defect')).toBe('1Major defect')
    })

    it('shows correct minor defect count', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(countFor('Minor defect')).toBe('1Minor defect')
    })

    it('shows a dangerous defect count on the EU scale', () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: {
          ...BASE_INSPECTION,
          items: [PASS_ITEM, { ...FAIL_ITEM, condition: 'dangerous' }],
        },
      }
      render(<InspectionView {...props} />)
      expect(countFor('Dangerous defect')).toBe('1Dangerous defect')
    })

    it('excludes not_inspected items from the summary', () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: {
          ...BASE_INSPECTION,
          items: [PASS_ITEM, { ...FAIL_ITEM, condition: 'not_inspected' }],
        },
      }
      render(<InspectionView {...props} />)
      expect(countFor('No defect')).toBe('1No defect')
      expect(countFor('Major defect')).toBe('0Major defect')
    })
  })

  describe('inspection items', () => {
    it('renders inspection items grouped by section', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getByText('Engine')).toBeInTheDocument()
      expect(screen.getByText('Brakes')).toBeInTheDocument()
      expect(screen.getByText('Tires')).toBeInTheDocument()
    })

    it('labels a passing item with the EU no-defect grade', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getAllByText('No defect').length).toBeGreaterThan(0)
    })

    it('labels a failing item as a major defect', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getAllByText('Major defect').length).toBeGreaterThan(0)
    })

    it('labels an attention item as a minor defect', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getAllByText('Minor defect').length).toBeGreaterThan(0)
    })

    it('uses the plain scale when the template asks for it', () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: {
          ...BASE_INSPECTION,
          template: { name: 'Full Inspection', severityScale: 'basic' },
        },
      }
      render(<InspectionView {...props} />)
      expect(screen.getAllByText('Attention').length).toBeGreaterThan(0)
      expect(screen.queryByText('Minor defect')).not.toBeInTheDocument()
    })

    it('gives a test verdict on the EU scale', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getByRole('heading', { name: 'Fail — major defects' })).toBeInTheDocument()
    })

    it("sums up a workshop's own check without a test verdict", () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: {
          ...BASE_INSPECTION,
          template: { name: 'Standard multi-point inspection', severityScale: 'basic' },
        },
      }
      render(<InspectionView {...props} />)
      expect(screen.getByRole('heading', { name: 'Some items need work' })).toBeInTheDocument()
      expect(screen.queryByText(/the vehicle fails/i)).not.toBeInTheDocument()
    })

    it('renders item notes when present', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      // Once in the deficiencies summary and once in the full results.
      expect(screen.getAllByText('Worn down to 2mm').length).toBeGreaterThan(0)
    })

    it('does not render not_inspected items', () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: {
          ...BASE_INSPECTION,
          items: [{ ...PASS_ITEM, condition: 'not_inspected', name: 'Hidden Item' }],
        },
      }
      render(<InspectionView {...props} />)
      expect(screen.queryByText('Hidden Item')).not.toBeInTheDocument()
    })
  })

  describe('quote request button', () => {
    it('shows Request a Quote button when there are issues', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getByRole('button', { name: /request a quote/i })).toBeInTheDocument()
    })

    it('does not show Request a Quote button when all items pass', () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: { ...BASE_INSPECTION, items: [PASS_ITEM] },
      }
      render(<InspectionView {...props} />)
      expect(screen.queryByRole('button', { name: /request a quote/i })).not.toBeInTheDocument()
    })

    it('says what happens next once a quote is asked for, and lets it be cancelled', () => {
      render(<InspectionView {...DEFAULT_PROPS} hasExistingQuoteRequest={true} />)
      expect(screen.getByRole('status')).toHaveTextContent(
        'The workshop has been told and will send you a quote.'
      )
      expect(screen.getByRole('button', { name: 'Cancel request' })).toBeInTheDocument()
    })

    it('does not offer it again while the workshop writes the quote', () => {
      render(<InspectionView {...DEFAULT_PROPS} quotePreparing />)
      expect(screen.getByRole('status')).toHaveTextContent('The workshop is working on your quote')
      expect(screen.queryByRole('button', { name: /request a quote/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument()
    })

    it('does not show Request a Quote when quote is already requested', () => {
      render(<InspectionView {...DEFAULT_PROPS} hasExistingQuoteRequest={true} />)
      expect(screen.queryByRole('button', { name: /^request a quote$/i })).not.toBeInTheDocument()
    })

    it('opens quote request dialog when button is clicked', async () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      await userEvent.click(screen.getByRole('button', { name: /request a quote/i }))
      expect(screen.getByTestId('quote-request-dialog')).toBeInTheDocument()
    })

    it('switches to Quote Requested state after dialog submission', async () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      await userEvent.click(screen.getByRole('button', { name: /request a quote/i }))
      await userEvent.click(screen.getByTestId('dialog-submit'))

      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent('Quote Requested')
        expect(screen.queryByRole('button', { name: /^request a quote$/i })).not.toBeInTheDocument()
      })
    })
  })

  describe('cancel quote request', () => {
    it('calls DELETE /api/public/forms/inspection-quote-request with correct body', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      })
      render(<InspectionView {...DEFAULT_PROPS} hasExistingQuoteRequest={true} />)
      await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          '/api/public/forms/inspection-quote-request',
          expect.objectContaining({ method: 'DELETE' })
        )
        const body = JSON.parse(mockFetch.mock.calls[0][1].body)
        expect(body.inspectionId).toBe('insp-1')
        expect(body.publicToken).toBe('pub-tok-insp')
      })
    })

    it('shows Request a Quote button after successful cancellation', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      })
      render(<InspectionView {...DEFAULT_PROPS} hasExistingQuoteRequest={true} />)
      await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }))

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /request a quote/i })).toBeInTheDocument()
      })
    })

    it('shows toast success after cancellation', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      })
      render(<InspectionView {...DEFAULT_PROPS} hasExistingQuoteRequest={true} />)
      await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }))

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith('Quote request cancelled')
      })
    })

    it('shows toast error when cancellation fails', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ success: false, error: 'Not found' }),
      })
      render(<InspectionView {...DEFAULT_PROPS} hasExistingQuoteRequest={true} />)
      await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }))

      await waitFor(() => {
        // In the customer's language, not the server's words; and the page is read again.
        expect(toast.error).toHaveBeenCalledWith('Failed to cancel request')
        expect(refresh).toHaveBeenCalled()
      })
    })
  })

  describe('Download PDF', () => {
    it('opens the PDF in a new window with the correct URL', async () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      await userEvent.click(screen.getByRole('button', { name: /download pdf/i }))
      expect(mockWindowOpen).toHaveBeenCalledWith(
        '/api/public/share/inspection/org-1/pub-tok-insp/pdf',
        '_blank'
      )
    })
  })

  describe('quote available banner', () => {
    it('shows the quote available banner when quoteShareUrl is provided', () => {
      render(<InspectionView {...DEFAULT_PROPS} quoteShareUrl="/share/quote/org-1/quote-tok" />)
      expect(screen.getByText(/a quote has been prepared/i)).toBeInTheDocument()
    })

    it('renders View Quote link pointing to the share URL', () => {
      render(<InspectionView {...DEFAULT_PROPS} quoteShareUrl="/share/quote/org-1/quote-tok" />)
      const link = screen.getByRole('link', { name: /view quote/i })
      expect(link).toHaveAttribute('href', '/share/quote/org-1/quote-tok')
    })

    it('does not show quote banner when quoteShareUrl is not provided', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.queryByText(/a quote has been prepared/i)).not.toBeInTheDocument()
    })
  })

  describe('image carousel', () => {
    // Use a PASS item (Check icon) to avoid collision with the Fail badge X icon
    const IMG_ITEM = {
      ...PASS_ITEM,
      name: 'Oil Level',
      imageUrls: ['/api/public/files/tok/services/photo1.jpg'],
    }

    it('renders inspection image thumbnails', () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: { ...BASE_INSPECTION, items: [IMG_ITEM] },
      }
      render(<InspectionView {...props} />)
      expect(screen.getByAltText('Oil Level 1')).toBeInTheDocument()
    })

    it('opens carousel when image is clicked', async () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: { ...BASE_INSPECTION, items: [IMG_ITEM] },
      }
      render(<InspectionView {...props} />)
      const thumbnail = screen.getByAltText('Oil Level 1').closest('button')!
      await userEvent.click(thumbnail)
      expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
    })

    it('closes carousel when X button is clicked', async () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: { ...BASE_INSPECTION, items: [IMG_ITEM] },
      }
      render(<InspectionView {...props} />)
      await userEvent.click(screen.getByAltText('Oil Level 1').closest('button')!)
      await userEvent.click(screen.getByRole('button', { name: 'Close image viewer' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('closes the viewer on Escape', async () => {
      const props = {
        ...DEFAULT_PROPS,
        inspection: { ...BASE_INSPECTION, items: [IMG_ITEM] },
      }
      render(<InspectionView {...props} />)
      await userEvent.click(screen.getByAltText('Oil Level 1').closest('button')!)
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  describe('a designed certificate', () => {
    // The sheet the workshop designed, built from this very inspection the
    // way the page builds it.
    const SPEC = buildCertificatePrintSpec({
      data: {
        ...BASE_INSPECTION,
        severityScale: 'eu',
        country: null,
        vehicleCategory: null,
        nextTestDue: null,
        certificateNumber: 'CERT-77',
        inspectorName: null,
        testLocation: null,
        template: { name: 'Full Inspection', severityScale: 'eu', country: null },
      },
      workshop: WORKSHOP,
      layoutConfig: getDefaultLayout('certificate'),
    })

    it('draws the sheet instead of the built-in report, and keeps the actions', () => {
      const props = {
        ...DEFAULT_PROPS,
        spec: SPEC,
        inspection: {
          ...BASE_INSPECTION,
          attachments: [
            {
              id: 'f-img',
              fileName: 'front.jpg',
              fileUrl: '/api/public/files/tok/front.jpg',
              fileType: 'image/jpeg',
              description: null,
            },
            {
              id: 'f-doc',
              fileName: 'regulator-form.pdf',
              fileUrl: '/api/public/files/tok/regulator-form.pdf',
              fileType: 'application/pdf',
              description: null,
            },
          ],
        },
      }
      render(<InspectionView {...props} />)
      // The sheet carries the certificate's own data.
      expect(screen.getAllByText('CERT-77').length).toBeGreaterThan(0)
      // The hand-built report stays home: no page heading, no summary strip.
      expect(screen.queryByText('Vehicle Inspection')).not.toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Summary' })).not.toBeInTheDocument()
      // The customer can still ask for a quote and download the PDF.
      expect(screen.getByRole('button', { name: /request/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument()
      // Photos are on the sheet; a document the sheet can only name stays a link.
      expect(screen.queryByAltText('front.jpg')).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: /regulator-form\.pdf/ })).toHaveAttribute(
        'href',
        '/api/public/files/tok/regulator-form.pdf'
      )
    })

    it('lists the photos and videos of the checks the sheet leaves out', async () => {
      const photo = '/api/public/files/tok/inspections/pads.jpg'
      const props = {
        ...DEFAULT_PROPS,
        spec: SPEC,
        inspection: {
          ...BASE_INSPECTION,
          items: [
            {
              ...FAIL_ITEM,
              imageUrls: [photo, '/api/public/files/tok/inspections/noise.mp4'],
            },
          ],
        },
      }
      const { container } = render(<InspectionView {...props} />)
      expect(screen.getByText('Photos and documents')).toBeInTheDocument()
      expect(container.querySelector(`img[src="${photo}"]`)).not.toBeNull()
      expect(container.querySelector('video')?.getAttribute('src')).toContain('noise.mp4')
    })

    it('draws the built-in report when there is no design', () => {
      render(<InspectionView {...DEFAULT_PROPS} />)
      expect(screen.getByText('Vehicle Inspection')).toBeInTheDocument()
      expect(screen.getByText('Quality Auto')).toBeInTheDocument()
    })
  })
})
