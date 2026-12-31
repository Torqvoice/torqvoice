/**
 * Two ways the work order page could mislead whoever stands at the desk.
 *
 * "Notify" on a job nobody had started came filled in with "Your vehicle is
 * ready for pickup!", one press of Send from the customer coming for a car that
 * was not done. And a part scanned onto a locked invoice was announced as
 * added, though a locked page saves nothing.
 */
import { useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const membership = vi.hoisted(() => ({ value: null as unknown }))
const page = vi.hoisted(() => ({
  status: 'pending',
  /** What the hardware scanner calls with the code it read. */
  scan: async (_barcode: string): Promise<void> => undefined,
}))
const { lookupPartByBarcode, getSmsTemplates, addPart } = vi.hoisted(() => ({
  lookupPartByBarcode: vi.fn(),
  getSmsTemplates: vi.fn(),
  addPart: vi.fn(),
}))

vi.mock('@/lib/cached-session', () => ({
  getCachedMembership: async () => membership.value,
}))
vi.mock('@/features/inspections/Components/NewInspectionDialog', () => ({
  NewInspectionDialog: () => null,
}))

const resolveFinding = vi.fn()
const router = { push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/vehicles/Actions/findingActions', () => ({
  resolveFinding: (input: unknown) => resolveFinding(input),
}))
vi.mock('@/features/vehicles/Actions/serviceActions', () => ({
  updateServiceRecordTitle: vi.fn(),
  updateServiceStatus: vi.fn(),
  updateServiceRecord: vi.fn(),
}))
vi.mock('@/features/settings/Actions/timezoneActions', () => ({ adoptDetectedTimezone: vi.fn() }))
vi.mock('@/features/email/Actions/emailActions', () => ({ sendInvoiceEmail: vi.fn() }))
vi.mock('@/features/settings/Actions/documentLockActions', () => ({
  setInvoiceEditUnlocked: vi.fn(),
}))
vi.mock('@/features/inventory/Actions/lookupPartByBarcode', () => ({
  lookupPartByBarcode: (barcode: string) => lookupPartByBarcode(barcode),
}))
vi.mock('@/features/sms/Actions/smsActions', () => ({ getSmsTemplates: () => getSmsTemplates() }))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@/hooks/use-hardware-scanner', () => ({
  useHardwareScanner: ({ onScan }: { onScan: (barcode: string) => Promise<void> }) => {
    page.scan = onScan
  },
}))
vi.mock('@/hooks/use-save-shortcut', () => ({ useSaveShortcut: () => undefined }))
vi.mock('@/features/realtime/hooks', () => ({ useLiveRecord: () => undefined }))

const { passThrough } = vi.hoisted(() => ({
  passThrough: ({ children }: { children?: React.ReactNode }) => children,
}))
vi.mock('@/features/settings/Components/ShopFeeContext', () => ({ ShopFeeProvider: passThrough }))
vi.mock('@/features/settings/Components/LineTaxContext', () => ({ LineTaxProvider: passThrough }))
vi.mock('@/features/settings/Components/WorkshopTaxOffer', () => ({
  useTaxOfferValue: () => null,
  WorkshopTaxOfferProvider: passThrough,
}))
vi.mock('@/features/fault-codes/Components/FaultCodesOnJob', () => ({
  FaultCodesJobProvider: passThrough,
}))
vi.mock('@/components/document-lock-banner', () => ({ DocumentLockBanner: () => null }))
vi.mock('@/features/vehicles/Components/service-page/InvoiceDesignMenu', () => ({
  InvoiceDesignMenu: () => null,
}))
vi.mock('@/features/vehicles/Components/service-page/PayCodeButton', () => ({
  PayCodeButton: () => null,
}))
vi.mock('@/features/messaging/Components/SendDocumentDialog', () => ({
  SendDocumentDialog: () => null,
}))
vi.mock('@/features/vehicles/Components/service-detail/ImageCarousel', () => ({
  ImageCarousel: () => null,
}))
vi.mock('@/features/vehicles/Components/service-detail/ShareDialog', () => ({
  ShareDialog: () => null,
}))
vi.mock('@/components/notify-customer-dialog', () => ({
  NotifyCustomerDialog: ({ open, defaultMessage }: { open: boolean; defaultMessage: string }) =>
    open ? <textarea aria-label="Message" readOnly value={defaultMessage} /> : null,
}))
vi.mock('@/components/pdf-preview-dialog', () => ({ PdfPreviewDialog: () => null }))
vi.mock('@/features/vehicles/Components/service-edit/InventoryPickerDialog', () => ({
  InventoryPickerDialog: () => null,
}))
vi.mock('@/components/barcode-scanner-dialog', () => ({ BarcodeScannerDialog: () => null }))
vi.mock('@/features/labor-presets/Components/LaborPresetPickerDialog', () => ({
  LaborPresetPickerDialog: () => null,
}))
vi.mock('@/features/status-reports/Components/StatusReportList', () => ({
  StatusReportList: () => null,
}))
vi.mock('@/features/vehicles/Components/service-page/ServiceHeaderActions', () => ({
  ServiceHeaderActions: ({ onNotifyCustomer }: { onNotifyCustomer: () => void }) => (
    <button type="button" onClick={onNotifyCustomer}>
      Notify
    </button>
  ),
}))
vi.mock('@/features/vehicles/Components/service-page/LaborAddedBanner', () => ({
  LaborAddedBanner: () => null,
}))
vi.mock('@/features/vehicles/Components/service-page/LeaveUnsavedDialog', () => ({
  LeaveUnsavedDialog: () => null,
}))
vi.mock('@/features/realtime/Components/PresenceChips', () => ({ PresenceChips: () => null }))

type Line = { description: string }

vi.mock('@/features/vehicles/Components/service-page/modern/ModernDetails', () => ({
  ModernDetails: () => null,
}))
vi.mock('@/features/vehicles/Components/service-page/ObservationsManager', () => ({
  ObservationsManager: () => null,
}))

/** The form state, with real lines and nothing else the page needs here. */
vi.mock('@/features/vehicles/Components/service-page/useServiceFormState', () => ({
  useServiceFormState: () => {
    const [laborItems, setLaborItems] = useState<Line[]>([])
    return {
      laborItems,
      dirtySetLaborItems: setLaborItems,
      dirtySetPartItems: addPart,
      dirtySetType: vi.fn(),
      concerns: [],
      status: page.status,
      paymentStatus: 'unpaid',
      taxRate: 0,
      type: 'repair',
      warranty: { warrantyStatus: 'none' },
      vehicleName: '2019 Volvo V70',
      hasUnsavedChanges: false,
      isDirty: () => false,
      loading: false,
      showSaved: false,
      balanceDue: 0,
      formRef: { current: null },
      blockedLeave: null,
      laborAddedElsewhere: [],
      partsAddedElsewhere: [],
      changedElsewhere: { kept: [], replaced: [] },
      dismissChangedElsewhere: vi.fn(),
      adoptedFields: {},
      acknowledgeSavedFields: vi.fn(),
      imageAttachments: [],
      showPresetPicker: false,
      showInventoryPicker: false,
      showBarcodeScanner: false,
      setShowPresetPicker: vi.fn(),
      setShowInventoryPicker: vi.fn(),
      setShowBarcodeScanner: vi.fn(),
      setStatus: vi.fn(),
      markDirty: vi.fn(),
      flashSaved: vi.fn(),
      saveNow: vi.fn(),
      stayOnPage: vi.fn(),
      leaveWithoutSaving: vi.fn(),
      applyLaborAddedElsewhere: vi.fn(),
      applyPartsAddedElsewhere: vi.fn(),
    }
  },
}))
vi.mock('@/features/vehicles/Components/service-page/useServiceActions', () => ({
  useServiceActions: () => ({
    carouselIndex: null,
    setCarouselIndex: vi.fn(),
    downloading: false,
    handleDelete: vi.fn(),
    handleDownloadPDF: vi.fn(),
    handleSubmit: vi.fn(),
    saveNow: vi.fn(),
    paymentNotifyMessage: '',
    showPaymentNotifyDialog: false,
    setShowPaymentNotifyDialog: vi.fn(),
    showEmailDialog: false,
    setShowEmailDialog: vi.fn(),
    showShareDialog: false,
    setShowShareDialog: vi.fn(),
  }),
}))

import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { ServicePageClient } from '@/features/vehicles/Components/service-page/ServicePageClient'

function renderPage({ status, locked = false }: { status: string; locked?: boolean }) {
  page.status = status
  const props = {
    record: {
      id: 'job1',
      title: 'Annual service',
      status,
      invoiceNumber: 'WO-1001',
      customer: { id: 'c1', name: 'Kari Nordmann', email: null, phone: '+4790000000' },
      vehicle: { id: 'v1', year: 2019, make: 'Volvo', model: 'V70', customer: null },
      publicToken: null,
    },
    vehicleId: 'v1',
    organizationId: 'org1',
    lockState: { locked, unlockedAt: null },
    canUnlock: false,
    canTakePayment: true,
    currencyCode: 'NZD',
    unitSystem: 'metric',
    initialData: { invoiceDate: '', invoiceDueDate: '' },
    openObservations: [],
  }
  // Only what this part of the page reads is given.
  render(<ServicePageClient {...(props as unknown as Parameters<typeof ServicePageClient>[0])} />)
}

beforeEach(() => {
  vi.clearAllMocks()
  getSmsTemplates.mockResolvedValue({ success: false })
  lookupPartByBarcode.mockResolvedValue({
    success: true,
    data: { id: 'p1', name: 'Brake pads', unitCost: 40, sellPrice: 60 },
  })
})

describe('the message "Notify" opens with', () => {
  async function messageFor(status: string) {
    renderPage({ status })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Notify' }))
    })
    return (await screen.findByRole('textbox', { name: 'Message' })) as HTMLTextAreaElement
  }

  it('is empty on a job that has not been started', async () => {
    expect((await messageFor('pending')).value).toBe('')
  })

  it('says the work has started on a job in progress', async () => {
    expect((await messageFor('in-progress')).value).toContain('Work has started on your vehicle')
  })

  it("is the workshop's own Completed text on a finished job, as in the work order list", async () => {
    getSmsTemplates.mockResolvedValue({
      success: true,
      data: {
        templates: { [SETTING_KEYS.SMS_TEMPLATE_STATUS_COMPLETED]: 'All done, {customer_name}!' },
        notify: {},
      },
    })
    expect((await messageFor('completed')).value).toBe('All done, Kari Nordmann!')
  })
})

describe('scanning a part', () => {
  it('adds it to an open job', async () => {
    renderPage({ status: 'in-progress' })
    await act(() => page.scan('12345'))
    expect(addPart).toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalled()
  })

  it('says it was not added when the invoice is locked', async () => {
    renderPage({ status: 'completed', locked: true })
    await act(() => page.scan('12345'))
    expect(toast.error).toHaveBeenCalledWith('This invoice is locked, so the part was not added.')
    expect(toast.success).not.toHaveBeenCalled()
    expect(addPart).not.toHaveBeenCalled()
  })
})
