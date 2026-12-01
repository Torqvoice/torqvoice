/**
 * The designer opened with a real document: its own content on the canvas,
 * also in sections switched on there, what Save writes for a document with a
 * design of its own and for one that follows the default, and the question
 * asked afterwards about a locked invoice.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/components/confirm-dialog'
import { DateSettingsProvider } from '@/components/date-settings-context'
import { InvoiceDesigner } from '@/features/invoice-designer/Components/InvoiceDesigner'
import type { DesignerTemplate, SavedDesign } from '@/features/invoice-designer/Components/types'
import type { DesignerRecord } from '@/features/invoice-designer/Lib/recordDocument'
import { getDefaultInvoiceLayout } from '@/features/settings/Schema/invoiceLayoutSchema'

const noop = () => undefined
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = noop
    unobserve = noop
    disconnect = noop
  }
)
Element.prototype.scrollIntoView = noop

const actions = vi.hoisted(() => ({
  setSettings: vi.fn(),
  saveInvoiceLayoutConfig: vi.fn(),
  saveDocumentDesign: vi.fn(),
  reapplyDesignToInvoice: vi.fn(),
  push: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: actions.push, refresh: vi.fn() }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/settings/Actions/timezoneActions', () => ({ adoptDetectedTimezone: vi.fn() }))
vi.mock('@/features/settings/Actions/settingsActions', () => ({
  setSettings: actions.setSettings,
}))
vi.mock('@/features/settings/Actions/invoiceLayoutActions', () => ({
  saveInvoiceLayoutConfig: actions.saveInvoiceLayoutConfig,
  saveQuoteLayoutConfig: vi.fn(),
  saveCertificateLayoutConfig: vi.fn(),
  saveWorkOrderLayoutConfig: vi.fn(),
}))
vi.mock('@/features/invoice-designer/Actions/documentDesignActions', () => ({
  saveDocumentDesign: actions.saveDocumentDesign,
  getDocumentDesignUsage: vi.fn(),
  deleteDocumentDesign: vi.fn(),
  applyDocumentDesign: vi.fn(),
  setDocumentDesignRule: vi.fn(),
}))
vi.mock('@/features/invoices/Actions/invoiceDesignActions', () => ({
  reapplyDesignToInvoice: actions.reapplyDesignToInvoice,
}))

const template: DesignerTemplate = {
  primaryColor: '#475569',
  fontFamily: 'Helvetica',
  headerStyle: 'compact',
  logoSize: 100,
  logoUrl: '',
  backgroundColor: '',
  textColor: '',
  companyTextColor: '',
  frameBorderColor: '',
  frameShadow: 'true',
  frameRadius: 0,
  frameSide: 'left',
}

const saved = (id: string, name: string): SavedDesign => ({
  id,
  name,
  documentType: 'invoice',
  savedAt: '2026-11-20T10:00:00Z',
  layout: getDefaultInvoiceLayout(),
  template,
  autoRule: null,
})
const HOUSE = saved('house', 'House style')
const FLEET = saved('fleet', 'Fleet customers')

const record = (over: Partial<DesignerRecord> = {}): DesignerRecord => ({
  type: 'invoice',
  id: 'rec-1',
  number: '2026-1099',
  customer: 'Nordvik Transport',
  locked: false,
  backPath: '/vehicles/veh-1/service/rec-1',
  design: null,
  update: null,
  content: {
    type: 'invoice',
    input: {
      data: {
        id: 'rec-1',
        title: 'Front axle brakes',
        description: null,
        type: 'repair',
        serviceDate: new Date('2026-11-24T09:00:00Z'),
        shopName: null,
        techName: null,
        mileage: null,
        diagnosticNotes: null,
        invoiceNotes: null,
        subtotal: 124,
        taxRate: 0,
        taxAmount: 0,
        totalAmount: 124,
        cost: 124,
        invoiceNumber: '2026-1099',
        partItems: [
          {
            partNumber: 'BP-2210',
            name: 'Real brake pad set',
            quantity: 1,
            unitPrice: 124,
            total: 124,
          },
        ],
        laborItems: [],
        customer: {
          name: 'Nordvik Transport',
          email: null,
          phone: null,
          address: null,
          company: null,
        },
        vehicle: null,
      },
      workshop: { name: 'Fjord Bil', address: '', phone: '', email: '' },
      labels: {},
      locale: 'en',
      inspectionResults: {
        severityScale: 'eu',
        country: null,
        items: [
          {
            id: 'c1',
            name: 'Real worn brake hose',
            section: 'Brakes',
            condition: 'fail',
            notes: null,
            sortOrder: 1,
          },
        ],
      },
    },
  },
  ...over,
})

function open(
  rec: DesignerRecord | null,
  { active = 'design:house', designs = [HOUSE, FLEET] } = {}
) {
  return render(
    <DateSettingsProvider dateFormat="yyyy-MM-dd" timezone="UTC">
      <ConfirmProvider>
        <InvoiceDesigner
          initialDocumentType="invoice"
          initialView="designer"
          invoiceTemplate={template}
          quoteTemplate={template}
          initialSavedDesigns={designs}
          initialActiveDesigns={{ invoice: active, quote: '', certificate: '', work_order: '' }}
          record={rec}
          workshop={{
            name: 'Fjord Bil',
            address: '',
            phone: '',
            email: '',
            slogan: '',
            orgNumber: '',
            paymentTerms: '',
            logoUrl: '',
          }}
          customFields={[]}
        />
      </ConfirmProvider>
    </DateSettingsProvider>
  )
}

const bar = () => screen.getByTestId('designer-record-bar')
const saveButton = () => screen.getByRole('button', { name: /save design|saved/i })
/** One real edit: a section switched on or off. */
const edit = (section = 'parts_table') => userEvent.click(screen.getByTestId(`rail-eye-${section}`))
const own = { design: { id: 'fleet', name: 'Fleet customers' } }

beforeEach(() => {
  vi.clearAllMocks()
  for (const name of ['setSettings', 'saveInvoiceLayoutConfig', 'reapplyDesignToInvoice'] as const)
    actions[name].mockResolvedValue({ success: true })
  actions.saveDocumentDesign.mockImplementation(async (input) => ({
    success: true,
    data: { ...saved(input.id ?? 'new', input.name), layout: input.layout },
  }))
})

describe('what is on the canvas', () => {
  it('draws the real document instead of the sample', () => {
    open(record())
    expect(screen.getAllByText('Real brake pad set').length).toBeGreaterThan(0)
    expect(within(bar()).getByText('Invoice 2026-1099')).toBeInTheDocument()
    expect(within(bar()).getByText('Nordvik Transport')).toBeInTheDocument()
  })

  it('draws real content in a section switched on in the canvas', async () => {
    open(record())
    expect(screen.queryByText('Real worn brake hose')).toBeNull()
    await edit('defects')
    expect(screen.getAllByText('Real worn brake hose').length).toBeGreaterThan(0)
  })

  it('marks a section the document has nothing for as empty, with no sample in it', () => {
    open(record())
    expect(within(screen.getByTestId('rail-warranty')).getByText('empty')).toBeInTheDocument()
  })

  it('moves the category totals with the table they belong to', async () => {
    // The combined table leaves the Parts subtotal out, as the print does.
    open(record())
    const partsCells = () => screen.queryAllByText('Parts').length
    const before = partsCells()
    await edit('items_table')
    expect(partsCells()).toBeLessThan(before)
  })

  it('keeps the sample, and no bar, on the other documents’ tabs', async () => {
    open(record())
    await userEvent.click(screen.getByRole('button', { name: 'Quote' }))
    expect(screen.queryByTestId('designer-record-bar')).toBeNull()
    expect(screen.queryByText('Real brake pad set')).toBeNull()
  })

  it('opens with nothing unsaved, whichever design it opens with', () => {
    open(record(own))
    expect(saveButton()).toBeDisabled()
  })

  it('goes back to settings without a document, as before', async () => {
    open(null)
    await userEvent.click(screen.getByRole('button', { name: /Back to settings/ }))
    expect(actions.push).toHaveBeenCalledWith('/settings/templates')
  })

  it('goes back to the invoice in the app', async () => {
    open(record())
    await userEvent.click(screen.getByRole('button', { name: /Back to invoice/ }))
    expect(actions.push).toHaveBeenCalledWith('/vehicles/veh-1/service/rec-1')
  })

  it('goes back to it from the templates too', async () => {
    open(record())
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    await userEvent.click(screen.getByRole('button', { name: /Back to invoice/ }))
    expect(actions.push).toHaveBeenCalledWith('/vehicles/veh-1/service/rec-1')
  })
})

describe('a document with a design of its own', () => {
  it('says what Save updates, and updates that design alone', async () => {
    open(record(own))
    expect(bar()).toHaveTextContent('Design: Fleet customers')
    expect(bar()).toHaveTextContent('Not your default. Save updates “Fleet customers” only')
    await edit()
    await userEvent.click(saveButton())

    expect(actions.saveDocumentDesign).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'fleet', name: 'Fleet customers', documentType: 'invoice' })
    )
    expect(actions.saveInvoiceLayoutConfig).not.toHaveBeenCalled()
    expect(actions.setSettings).not.toHaveBeenCalled()
    expect(saveButton()).toBeDisabled()
  })

  it('saves as always when that design is also the default', async () => {
    open(record(own), { active: 'design:fleet' })
    expect(bar()).toHaveTextContent('Save updates your default invoice design')
    await edit()
    await userEvent.click(saveButton())
    expect(actions.saveInvoiceLayoutConfig).toHaveBeenCalled()
    expect(actions.setSettings).toHaveBeenCalledWith(
      expect.objectContaining({ 'invoice.activeDesign': 'design:fleet' })
    )
  })

  it('goes back to saving the default when another design is picked, and the bar follows', async () => {
    open(record(own))
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    await userEvent.click(screen.getByRole('button', { name: /House style/ }))
    expect(bar()).toHaveTextContent(
      'Save updates your default invoice design. This invoice keeps “Fleet customers”'
    )
    await userEvent.click(saveButton())
    expect(actions.setSettings).toHaveBeenCalledWith(
      expect.objectContaining({ 'invoice.activeDesign': 'design:house' })
    )
    expect(actions.reapplyDesignToInvoice).not.toHaveBeenCalled()
  })
})

describe('a document that follows the default', () => {
  it('saves exactly as from settings', async () => {
    open(record())
    expect(bar()).toHaveTextContent('Save updates your default invoice design')
    await edit()
    await userEvent.click(saveButton())
    expect(actions.saveInvoiceLayoutConfig).toHaveBeenCalled()
    expect(actions.setSettings).toHaveBeenCalledWith(
      expect.objectContaining({ 'invoice.activeDesign': 'design:house' })
    )
  })

  it('says so when another design would become the default', async () => {
    open(record())
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    await userEvent.click(screen.getByRole('button', { name: /Fleet customers/ }))
    expect(bar()).toHaveTextContent('Save makes “Fleet customers” your default invoice design')
  })
})

describe('the question after saving the design of a locked invoice', () => {
  const locked = { locked: true, update: { designId: null } }
  const saveOne = async () => {
    await edit()
    await userEvent.click(saveButton())
  }
  const dialog = () => screen.findByRole('alertdialog')

  it('updates the invoice on yes, leaving it to follow its customer or the default', async () => {
    open(record({ ...own, ...locked }))
    expect(bar()).toHaveTextContent('Locked')
    await saveOne()
    expect(await dialog()).toHaveTextContent('“Fleet customers” is saved')
    await userEvent.click(screen.getByRole('button', { name: /^Update this invoice/ }))
    await waitFor(() => expect(actions.reapplyDesignToInvoice).toHaveBeenCalledWith('rec-1', null))
  })

  it('keeps a pinned invoice pinned to the design it has', async () => {
    open(record({ ...own, locked: true, update: { designId: 'fleet' } }))
    await saveOne()
    await dialog()
    await userEvent.click(screen.getByRole('button', { name: /^Update this invoice/ }))
    await waitFor(() =>
      expect(actions.reapplyDesignToInvoice).toHaveBeenCalledWith('rec-1', 'fleet')
    )
  })

  it('leaves the invoice as sent on no', async () => {
    open(record(locked))
    await saveOne()
    expect(await dialog()).toHaveTextContent('Your default design is saved')
    await userEvent.click(screen.getByRole('button', { name: /^Keep as sent/ }))
    await act(async () => undefined)
    expect(actions.reapplyDesignToInvoice).not.toHaveBeenCalled()
  })

  it('is not asked of someone who may not change it', async () => {
    open(record({ locked: true, update: null }))
    await saveOne()
    expect(actions.setSettings).toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('is not asked when the save failed', async () => {
    actions.saveDocumentDesign.mockResolvedValue({ success: false, error: 'no' })
    open(record(locked))
    await saveOne()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('is not asked when the default was not written', async () => {
    actions.setSettings.mockResolvedValue({ success: false, error: 'no' })
    open(record(locked))
    await saveOne()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
