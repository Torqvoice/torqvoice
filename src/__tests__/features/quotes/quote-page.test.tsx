/**
 * The quote page as somebody writing a quote uses it: the real page, form and
 * lines, with the server's answers and the panels around them cut out.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The narrow page: one column, as on a tablet.
vi.stubGlobal('matchMedia', () => ({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}))

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  updateQuote: vi.fn(),
  convert: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/quotes/quote-1',
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: mocks.toastError },
}))
vi.mock('@/components/glass-modal', () => ({ useGlassModal: () => ({ open: vi.fn() }) }))
vi.mock('@/components/confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/confirm-dialog')>()),
  useConfirm: () => vi.fn(async () => true),
}))
vi.mock('@/features/quotes/Actions/quoteActions', () => ({
  updateQuote: mocks.updateQuote,
  updateQuoteStatus: vi.fn(),
  deleteQuote: vi.fn(),
  convertQuoteToServiceRecord: mocks.convert,
  addQuoteToServiceRecord: vi.fn(),
  getQuoteConversionConflicts: vi.fn(async () => ({ success: true, data: [] })),
  getWorkOrdersForQuoteConversion: vi.fn(async () => ({ success: true, data: [] })),
}))
vi.mock('@/features/quotes/Actions/quoteResponseActions', () => ({
  acknowledgeQuoteResponse: vi.fn(),
}))
vi.mock('@/features/quotes/Actions/quoteShareActions', () => ({
  generateQuotePublicLink: vi.fn(),
  revokeQuotePublicLink: vi.fn(),
}))
vi.mock('@/features/settings/Actions/documentLockActions', () => ({
  setQuoteEditUnlocked: vi.fn(),
}))
vi.mock('@/features/email/Actions/emailActions', () => ({ sendQuoteEmail: vi.fn() }))
vi.mock('@/features/customer-reference/Actions/setQuoteReference', () => ({
  setQuoteReference: vi.fn(),
}))
vi.mock('@/features/settings/Components/WorkshopTaxOffer', () => ({
  useTaxOfferValue: () => null,
  WorkshopTaxOfferProvider: ({ children }: { children: React.ReactNode }) => children,
  WorkshopTaxOfferPrompt: () => null,
}))
vi.mock('@/features/messaging/Components/SendDocumentDialog', () => ({
  SendDocumentDialog: ({ open }: { open: boolean }) => (open ? <p>Send dialog</p> : null),
}))
vi.mock('@/components/pdf-preview-dialog', () => ({ PdfPreviewDialog: () => null }))
vi.mock('@/components/shared-link-card', () => ({ SharedLinkCard: () => null }))
vi.mock('@/features/quotes/Components/QuoteShareDialog', () => ({ QuoteShareDialog: () => null }))
vi.mock('@/features/quotes/Components/ConvertTypedQuoteDialog', () => ({
  ConvertTypedQuoteDialog: () => null,
}))
vi.mock('@/features/quotes/Components/QuoteImagesManager', () => ({
  QuoteImagesManager: () => <p>The images</p>,
}))
vi.mock('@/features/quotes/Components/QuoteDocumentsManager', () => ({
  QuoteDocumentsManager: () => null,
}))
vi.mock('@/features/quotes/Components/QuoteNotesEditor', () => ({ QuoteNotesEditor: () => null }))
vi.mock('@/features/equipment/Components/WorkOnPicker', () => ({ WorkOnPicker: () => null }))
vi.mock('@/features/custom-fields/Components/CustomFieldsForm', () => ({
  CustomFieldsForm: () => null,
}))
vi.mock('@/features/vehicles/Components/service-page/WarrantySection', () => ({
  WarrantySection: () => null,
}))
vi.mock('@/features/vehicles/Components/service-edit/InventoryPickerDialog', () => ({
  InventoryPickerDialog: () => null,
}))
vi.mock('@/features/labor-presets/Components/LaborPresetPickerDialog', () => ({
  LaborPresetPickerDialog: () => null,
}))
vi.mock('@/features/vehicles/Components/labor-guide/LaborGuideButton', () => ({
  LaborGuideButton: () => null,
}))
vi.mock('@/features/quotes/Components/CustomerCombobox', () => ({ CustomerCombobox: () => null }))
// The list, cut down to a button per vehicle; it shows the one it was given.
vi.mock('@/features/quotes/Components/VehicleCombobox', () => ({
  VehicleCombobox: ({
    value,
    onChange,
  }: {
    value: string
    onChange: (id: string, vehicle: unknown) => void
  }) => (
    <div data-testid="vehicle-list" data-value={value}>
      <button type="button" onClick={() => onChange('v-2', vehicle('v-2', 'Golf'))}>
        Golf
      </button>
    </div>
  ),
}))

import { QuotePageClient } from '@/features/quotes/Components/QuotePageClient'

function vehicle(id: string, model: string) {
  return {
    id,
    make: 'VW',
    model,
    year: 2019,
    licensePlate: null,
    customerId: 'c-1',
    customer: { id: 'c-1', name: 'ZZ Customer' },
  }
}

const quote = {
  id: 'quote-1',
  quoteNumber: 'QT-1001',
  title: 'ZZ Brakes',
  status: 'draft',
  customer: { id: 'c-1', name: 'ZZ Customer', company: null, email: null, phone: null },
  vehicle: vehicle('v-1', 'Polo'),
  partItems: [],
  laborItems: [
    {
      description: 'Change pads',
      hours: 1,
      rate: 100,
      total: 100,
      pricingType: 'hourly',
      excluded: false,
    },
  ],
  taxRate: 0,
  taxInclusive: false,
  discountType: 'none',
  discountValue: 0,
  description: '',
  notes: '',
  validUntil: null,
  publicToken: null,
}

const openQuote = () =>
  render(
    <QuotePageClient
      quote={quote as never}
      organizationId="org"
      lockState={{ locked: false, reason: null, unlockedAt: null }}
      canUnlock
      defaultLaborRate={100}
      warrantyTexts={{} as never}
      distanceUnit="km"
    />
  )

const button = (name: string) => screen.getByRole('button', { name })
const press = async (name: string) => {
  fireEvent.click(button(name))
  // A save is waited on in steps of 50 ms.
  await act(() => vi.advanceTimersByTimeAsync(300))
}
const hours = () => screen.getByPlaceholderText('Hours')
const saved = () => mocks.updateQuote.mock.calls.at(-1)?.[0]

beforeEach(() => {
  vi.useFakeTimers()
  mocks.toastError.mockClear()
  mocks.updateQuote.mockReset().mockResolvedValue({ success: true, data: {} })
  mocks.convert.mockReset().mockResolvedValue({ success: true, data: { id: 'job-1' } })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('saving a quote', () => {
  it('saves a quarter of an hour', async () => {
    openQuote()
    fireEvent.change(hours(), { target: { value: '1.25' } })
    await press('Save')
    expect(saved().laborItems[0]).toMatchObject({ hours: '1.25', total: 125 })
  })

  it('saves it by itself too, without anybody pressing Save', async () => {
    openQuote()
    fireEvent.change(hours(), { target: { value: '1.25' } })
    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(saved().laborItems[0]).toMatchObject({ total: 125 })
    expect(screen.queryByText('Unsaved changes')).toBeNull()
  })

  it('says a quote needs its title, and does not send it without the edit', async () => {
    openQuote()
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: ' ' } })
    await press('Send')
    expect(mocks.updateQuote).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith('The quote needs a title before it can be saved.')
    expect(screen.queryByText('Send dialog')).toBeNull()
  })
})
