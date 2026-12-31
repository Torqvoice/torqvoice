'use client'

import type { PricingSettings } from '@/features/inventory/Lib/partPricing'
import { DEFAULT_CURRENCY_CODE } from '@/lib/currencies'
import type { ShopFeeConfig } from '@/features/settings/Lib/shopFee'
import { ShopFeeProvider } from '@/features/settings/Components/ShopFeeContext'
import { LineTaxProvider } from '@/features/settings/Components/LineTaxContext'
import {
  useTaxOfferValue,
  WorkshopTaxOfferProvider,
} from '@/features/settings/Components/WorkshopTaxOffer'
import type { LineTaxSettings } from '@/features/settings/Lib/workshopTax'
import { TAX_APPLIES_TO_ALL } from '@/lib/taxable-lines'
import { DocumentLockBanner } from '@/components/document-lock-banner'
import { setQuoteEditUnlocked } from '@/features/settings/Actions/documentLockActions'
import type { LockState } from '@/lib/document-lock'
import { useState, useCallback, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { quoteStatusLabel, shownQuoteStatus } from '@/features/quotes/Lib/quoteStatus'
import { useDateSettings } from '@/components/date-settings-context'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable'
import { sendQuoteEmail } from '@/features/email/Actions/emailActions'
import { SendDocumentDialog } from '@/features/messaging/Components/SendDocumentDialog'
import { revokeQuotePublicLink } from '@/features/quotes/Actions/quoteShareActions'
import { QuoteShareDialog } from '@/features/quotes/Components/QuoteShareDialog'
import { PdfPreviewDialog } from '@/components/pdf-preview-dialog'
import { QuoteImagesManager } from '@/features/quotes/Components/QuoteImagesManager'
import { QuoteDocumentsManager } from '@/features/quotes/Components/QuoteDocumentsManager'
import {
  ArrowLeft,
  Camera,
  Download,
  Eye,
  FileText,
  Globe,
  Loader2,
  Send,
  Paperclip,
  Save,
  Trash2,
} from 'lucide-react'
import { getCurrencySymbol } from '@/lib/format'
import { cn } from '@/lib/utils'
import { typedVehicleOf } from '../Lib/typedVehicle'
import { ConvertTargetChoice } from './ConvertTargetChoice'
import { ConvertTypedQuoteDialog } from './ConvertTypedQuoteDialog'
import type { QuoteAttachment, QuoteRecord, TabType } from './quote-page-types'
import { StatusBadge } from '@/components/status-badge'
import { useQuoteFormState } from './useQuoteFormState'
import { useSaveShortcut } from '@/hooks/use-save-shortcut'
import { LeaveUnsavedDialog } from '@/features/vehicles/Components/service-page/LeaveUnsavedDialog'
import {
  LaborPresetPickerDialog,
  type LaborPresetOption,
} from '@/features/labor-presets/Components/LaborPresetPickerDialog'
import { QuotePartsEditor } from './QuotePartsEditor'
import type { InventoryPartOption } from '@/features/vehicles/Components/service-edit/form-types'
import { presetLineRate } from '@/features/customers/Lib/laborRate'
import { QuoteLaborEditor } from './QuoteLaborEditor'
import { QuoteNotesEditor } from './QuoteNotesEditor'
import { QuoteRightColumn } from './QuoteRightColumn'
import { QuoteCustomerResponse } from './QuoteCustomerResponse'
import { VehicleCombobox } from './VehicleCombobox'
import { AddFromSearch } from '@/components/add-from-search'
import { usePlateLookupAccess } from '@/components/plate-lookup-context'
import { useServiceType } from '@/components/service-type-context'
import type { BookingVehicle } from '@/components/booking-launcher'
import { VehicleForm } from '@/features/vehicles/Components/VehicleForm'
import { plateFromSearch } from '@/features/vehicles/Lib/plate'
import { costFieldsForPrice, lineTotal } from '@/features/inventory/Lib/partPricing'
import type { LaborGuideJob } from '@/features/vehicles/Components/labor-guide/LaborGuideDialog'
import type { FluidPartLine } from '@/features/integrations/Lib/fluid-stock'
import type { WarrantyTexts } from '@/lib/warranty'

/** Below this the sidebar leaves too little for the lines and the totals side by
 *  side: the figures in both were cut off, so one goes under the other. */
const TWO_COLUMN_MIN_WIDTH = 1280

function useIsLargeScreen() {
  const [isLarge, setIsLarge] = useState(false)
  useEffect(() => {
    const mql = window.matchMedia(`(min-width: ${TWO_COLUMN_MIN_WIDTH}px)`)
    const onChange = () => setIsLarge(mql.matches)
    mql.addEventListener('change', onChange)
    setIsLarge(mql.matches)
    return () => mql.removeEventListener('change', onChange)
  }, [])
  return isLarge
}

/**
 * One action in the bar over the quote. On a phone the word goes under the icon,
 * as in the bar at the bottom of the screen, so all six fit and each says what
 * it does; from a small tablet up the two stand side by side.
 */
const BAR_BUTTON =
  'max-sm:h-12 max-sm:min-w-0 max-sm:flex-auto max-sm:flex-col max-sm:gap-0.5 max-sm:px-0.5 max-sm:text-[11px] max-sm:has-[>svg]:px-0.5'

/** No markup: a quote page rendered without the workshop's pricing settings. */
const NO_PARTS_PRICING: PricingSettings = {}

export function QuotePageClient({
  quote,
  organizationId,
  lockState,
  canUnlock,
  currencyCode = DEFAULT_CURRENCY_CODE,
  defaultTaxRate = 0,
  taxEnabled = true,
  defaultLaborRate = 0,
  shopFee = null,
  lineTax = { selective: false, applies: TAX_APPLIES_TO_ALL },
  partsPricing = NO_PARTS_PRICING,
  taxOffer = null,
  warrantyTexts,
  distanceUnit,
  laborPresets = [],
  inventoryParts = [],
  imageAttachments = [],
  documentAttachments = [],
  maxImages,
  maxDocuments,
}: {
  quote: QuoteRecord
  organizationId: string
  /**
   * Required rather than defaulted: a call site that forgot to wire it would
   * render a locked quote as editable, which is the trap this exists to close.
   */
  lockState: LockState
  canUnlock: boolean
  currencyCode?: string
  defaultTaxRate?: number
  taxEnabled?: boolean
  defaultLaborRate?: number
  /** The workshop's shop fee, for re-pricing a percentage one as lines change. */
  shopFee?: ShopFeeConfig | null
  /** How the workshop taxes its lines; every line taxed when left out. */
  lineTax?: LineTaxSettings
  /** The workshop's parts markup: default markup, matrix, and whether stock follows it. */
  partsPricing?: PricingSettings
  /** Set when the quote could be put on the workshop's tax; see workshopTaxOffer. */
  taxOffer?: { rate: number; currentRate: number } | null
  /** The workshop's stock warranty texts, for the warranty panel to fill in. */
  warrantyTexts: WarrantyTexts
  /** 'km' or 'mi', as the workshop measures distance. */
  distanceUnit: string
  laborPresets?: LaborPresetOption[]
  inventoryParts?: InventoryPartOption[]
  imageAttachments?: QuoteAttachment[]
  documentAttachments?: QuoteAttachment[]
  maxImages?: number
  maxDocuments?: number
}) {
  const cs = getCurrencySymbol(currencyCode)
  const router = useRouter()
  const isLarge = useIsLargeScreen()
  const t = useTranslations('quotes')
  const tStatus = useTranslations('quotes.statusLabels')
  const tPreview = useTranslations('common.pdfPreview')

  const state = useQuoteFormState({
    quote,
    currencyCode,
    defaultTaxRate,
    taxEnabled,
    defaultLaborRate,
    locked: lockState.locked,
    shopFee,
    taxApplies: lineTax.applies,
    partsPricing,
    t,
  })
  // A quote the workshop set to rejected itself has no message, not even the
  // empty one a customer's no without a reason leaves.
  const declinedByCustomer =
    state.status === 'rejected' && quote.customerMessage !== null && !quote.responseDismissedAt

  const { timezone } = useDateSettings()
  const shownStatus = shownQuoteStatus(
    { status: state.status, validUntil: quote.validUntil },
    timezone
  )

  const targets = state.targets
  // The lines not in the total, which a conversion does not take along.
  const leftOutCount = [...state.partItems, ...state.laborItems].filter((l) => l.excluded).length
  // Until another is picked, the quote still has the one it was saved with.
  const typedVehicle =
    state.typed.vehicle ?? (state.vehicleId || state.typed.cleared ? null : typedVehicleOf(quote))

  // Sending is what can lock the quote — by email or by link — so the page is
  // re-rendered to pick up the lock rather than leaving the fieldset open and
  // the next autosave to be refused.
  const handleQuoteSent = useCallback(() => router.refresh(), [router])

  useSaveShortcut(async () => {
    // The shortcut only saves; a refusal is already said on the page.
    if (state.hasUnsavedChanges) await state.saveNow()
  })

  const [showPresetPicker, setShowPresetPicker] = useState(false)
  const [showPdfPreview, setShowPdfPreview] = useState(false)
  // The vehicle being added from the conversion: its plate as typed in the
  // search, or an empty string; null while the form is closed.
  const [newVehicle, setNewVehicle] = useState<string | null>(null)
  const [addedVehicle, setAddedVehicle] = useState<BookingVehicle | null>(null)
  const { canCreate: canAddVehicle } = usePlateLookupAccess()
  const isMarine = useServiceType() === 'marine'
  const tBooking = useTranslations('calendar.appointment')
  const newVehicleLabel = (plate: string) =>
    plate
      ? tBooking(isMarine ? 'newVehicleNamedMarine' : 'newVehicleNamed', { plate })
      : tBooking(isMarine ? 'newVehicleMarine' : 'newVehicle')

  const handleSelectPreset = useCallback(
    (preset: LaborPresetOption) => {
      const rates = { customer: state.laborRate, workshop: defaultLaborRate }
      const newItems = preset.items.map((item) => {
        const rate = presetLineRate(item, rates)
        return {
          description: item.description,
          hours: item.hours,
          rate,
          total: item.hours * rate,
          pricingType: (item.pricingType as 'hourly' | 'service') || 'hourly',
          excluded: false,
        }
      })
      state.addLaborBulk(newItems)

      if (preset.parts?.length) {
        const newParts = preset.parts.map((part) => ({
          name: part.name,
          partNumber: part.partNumber || '',
          quantity: part.quantity,
          unit: part.unit ?? null,
          category: part.category ?? null,
          // The cost of the linked stock item, so the quote's margin is real.
          ...costFieldsForPrice(part.unitCost, part.unitPrice),
          costTaxPercent: part.costTaxPercent ?? null,
          unitPrice: part.unitPrice,
          total: lineTotal(part.quantity, part.unitPrice),
          excluded: false,
          inventoryPartId: part.inventoryPartId ?? null,
        }))
        state.addPartBulk(newParts)
      }
    },
    [defaultLaborRate, state]
  )

  // A job from the labor guide: its name and book hours at the customer's rate, or the workshop's.
  const handleAddGuideJob = useCallback(
    (job: LaborGuideJob) => {
      state.addLaborBulk([
        {
          description: job.description,
          hours: job.hours,
          rate: state.laborRate,
          total: job.hours * state.laborRate,
          pricingType: 'hourly',
          excluded: false,
        },
      ])
    },
    [state]
  )

  // A fluid from the labor guide: a stocked item at the quote's stock price,
  // the way a pick from stock is priced here, or a plain line to price.
  const handleAddGuidePart = useCallback(
    (line: FluidPartLine) => {
      state.addPartBulk([{ ...line, excluded: false }])
    },
    [state]
  )
  const guideStock = useMemo(
    () => ({ parts: inventoryParts, pricing: partsPricing }),
    [inventoryParts, partsPricing]
  )

  const handleDescriptionChange = useCallback(
    (v: string) => {
      state.setDescription(v)
      state.markDirty()
    },
    [state]
  )
  const handleNotesChange = useCallback(
    (v: string) => {
      state.setNotes(v)
      state.markDirty()
    },
    [state]
  )
  const handleRevoke = useCallback(async () => {
    const result = await revokeQuotePublicLink(quote.id)
    if (result.success) router.refresh()
    return result.success
  }, [quote.id, router])

  // A locked quote offers no editing, rather than letting someone retype a
  // line and meet the refusal on save. The lock is a fieldset per column, not
  // one around the whole tab: a disabled fieldset disables every button inside
  // it as well, and converting the quote or copying its link is not an edit.
  const leftColumn = (
    <fieldset disabled={lockState.locked} className="min-w-0 space-y-3">
      <QuotePartsEditor
        partItems={state.partItems}
        currencyCode={currencyCode}
        partsSubtotal={state.partsSubtotal}
        onUpdate={state.updatePart}
        onDelete={state.deletePart}
        onMove={state.movePart}
        onAdd={state.addPart}
        onAddBulk={state.addPartBulk}
        inventoryParts={inventoryParts}
        vehicle={state.selectedVehicle}
        partsPricing={partsPricing}
        t={t}
      />
      <QuoteLaborEditor
        laborItems={state.laborItems}
        currencyCode={currencyCode}
        cs={cs}
        laborSubtotal={state.laborSubtotal}
        customer={state.selectedCustomer}
        onUpdate={state.updateLabor}
        onDelete={state.deleteLabor}
        onMove={state.moveLabor}
        onAdd={state.addLabor}
        onAddService={state.addService}
        hasPresets={laborPresets.length > 0}
        onOpenPresets={() => setShowPresetPicker(true)}
        vehicleId={state.vehicleId || null}
        onAddGuideJob={handleAddGuideJob}
        onAddGuidePart={handleAddGuidePart}
        guideStock={guideStock}
        t={t}
      />
      <QuoteNotesEditor
        description={state.description}
        onDescriptionChange={handleDescriptionChange}
        notes={state.notes}
        onNotesChange={handleNotesChange}
        locked={lockState.locked}
        t={t}
      />
    </fieldset>
  )

  const rightColumn = (
    <QuoteRightColumn
      state={state}
      quote={quote}
      organizationId={organizationId}
      currencyCode={currencyCode}
      warrantyTexts={warrantyTexts}
      distanceUnit={distanceUnit}
      t={t}
      onRevoke={handleRevoke}
      lockReason={lockState.locked ? lockState.reason : null}
    />
  )

  const tTaxOffer = useTranslations('service.taxOffer')
  const taxOfferValue = useTaxOfferValue({
    offer: taxOffer,
    kind: 'quote',
    id: quote.id,
    locked: lockState.locked,
    finished: state.status !== 'draft',
    taxRate: state.taxRate,
    saveFirst: async () => {
      if (state.isDirty()) await state.saveNow()
      // The save ends a render before the page hears of it.
      await new Promise((resolve) => setTimeout(resolve, 0))
      return !state.isDirty()
    },
    unsavedMessage: tTaxOffer('saveFirst'),
  })

  return (
    <ShopFeeProvider value={shopFee}>
      <LineTaxProvider value={{ ...lineTax, untaxedDocument: state.taxRate <= 0 }}>
        <WorkshopTaxOfferProvider value={taxOfferValue}>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Header */}
            <div className="shrink-0 border-b bg-background px-4 py-2">
              {/* Title and actions share a row while both fit. On a phone the
                  actions drop to a row of their own, as on the work order,
                  instead of squeezing the title under them. */}
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <Link
                  href="/quotes"
                  className="flex min-w-0 flex-[1_1_16rem] items-center gap-3 text-foreground transition-colors hover:text-muted-foreground"
                >
                  <ArrowLeft className="h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <StatusBadge kind="quote" status={shownStatus} className="shrink-0">
                        {quoteStatusLabel(shownStatus, tStatus)}
                      </StatusBadge>
                      <h1 className="truncate text-lg font-semibold leading-tight">
                        {quote.title}
                      </h1>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {quote.quoteNumber || t('page.quote')}
                      {quote.customer ? ` · ${quote.customer.name}` : ''}
                    </p>
                  </div>
                </Link>
                <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
                  {state.hasUnsavedChanges && (
                    <span className="text-xs font-medium text-amber-600 dark:text-amber-400 max-sm:order-last">
                      {t('page.unsavedChanges')}
                    </span>
                  )}
                  {state.showSaved && !state.hasUnsavedChanges && (
                    <span className="text-xs font-medium text-green-600 dark:text-green-400 max-sm:order-last">
                      {t('page.saved')}
                    </span>
                  )}
                  <Button
                    type="submit"
                    form="quote-form"
                    size="sm"
                    disabled={state.saving}
                    variant={state.hasUnsavedChanges ? 'default' : 'outline'}
                    className={cn(BAR_BUTTON, state.hasUnsavedChanges && 'animate-pulse')}
                  >
                    {state.saving ? (
                      <Loader2 className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5" />
                    )}
                    <span className="max-w-full truncate">{t('page.save')}</span>
                  </Button>
                  <ButtonGroup className="max-sm:min-w-0 max-sm:flex-[5]">
                    <Button
                      variant="outline"
                      size="sm"
                      className={BAR_BUTTON}
                      disabled={state.saving}
                      onClick={async () => {
                        if (state.saving) return
                        if (state.hasUnsavedChanges && !(await state.saveNow())) return
                        setShowPdfPreview(true)
                      }}
                    >
                      <Eye className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5" />
                      <span className="max-w-full truncate">{tPreview('preview')}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className={BAR_BUTTON}
                      onClick={state.handleDownloadPDF}
                      disabled={state.downloading}
                    >
                      {state.downloading ? (
                        <Loader2 className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5" />
                      )}
                      <span className="max-w-full truncate">{t('page.pdf')}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className={BAR_BUTTON}
                      disabled={state.saving}
                      onClick={async () => {
                        if (state.saving) return
                        if (state.hasUnsavedChanges && !(await state.saveNow())) return
                        state.setShowEmailDialog(true)
                      }}
                    >
                      {state.saving ? (
                        <Loader2 className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5" />
                      )}
                      <span className="max-w-full truncate">{t('page.send')}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className={BAR_BUTTON}
                      disabled={state.saving}
                      onClick={async () => {
                        if (state.saving) return
                        if (state.hasUnsavedChanges && !(await state.saveNow())) return
                        state.setShowShareDialog(true)
                      }}
                    >
                      {state.saving ? (
                        <Loader2 className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5 animate-spin" />
                      ) : (
                        <Globe className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5" />
                      )}
                      <span className="max-w-full truncate">{t('page.share')}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className={cn(BAR_BUTTON, 'text-destructive hover:bg-destructive/10')}
                      onClick={state.handleDelete}
                    >
                      <Trash2 className="h-4 w-4 sm:mr-1 sm:h-3.5 sm:w-3.5" />
                      <span className="max-w-full truncate">{t('page.delete')}</span>
                    </Button>
                  </ButtonGroup>
                </div>
              </div>
            </div>

            {/* Tabs */}
            <div className="shrink-0 border-b bg-background px-4">
              <div className="flex gap-1">
                {[
                  { key: 'details' as TabType, label: t('page.tabs.details'), icon: FileText },
                  { key: 'images' as TabType, label: t('page.tabs.images'), icon: Camera },
                  { key: 'documents' as TabType, label: t('page.tabs.documents'), icon: Paperclip },
                ].map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => state.setActiveTab(key)}
                    className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                      state.activeTab === key
                        ? 'border-primary text-primary'
                        : 'border-transparent text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Above everything else: it is usually why the quote was opened. */}
            {(declinedByCustomer ||
              (quote.customerMessage &&
                (['changes_requested', 'draft', 'sent', 'rejected'].includes(state.status) ||
                  (state.status === 'accepted' && !quote.responseDismissedAt)))) && (
              <div className="shrink-0 px-4 pt-3">
                <QuoteCustomerResponse
                  quoteId={quote.id}
                  status={state.status}
                  declined={declinedByCustomer}
                  message={quote.customerMessage ?? ''}
                  respondedAt={quote.updatedAt}
                  resolving={state.resolving}
                  onResolve={state.handleResolveResponse}
                  t={t}
                />
              </div>
            )}

            {(lockState.locked || lockState.unlockedAt) && (
              <div className="shrink-0 px-4 pt-3">
                <DocumentLockBanner
                  state={lockState}
                  kind="quote"
                  canUnlock={canUnlock}
                  onSetUnlocked={(unlocked) => setQuoteEditUnlocked(quote.id, unlocked)}
                />
              </div>
            )}

            {/* Tab Content */}
            {/* Kept in place, only out of sight, while another tab is shown: the
                form is what a save reads, and taking it down lost the edits
                made just before and left Save, Send and PDF doing nothing.
                noValidate, and the rules checked in handleSubmit instead: the
                browser refused 1.25 hours for not being a tenth, and stopped
                the autosave without a word. */}
            <form
              id="quote-form"
              ref={state.formRef}
              onSubmit={state.handleSubmit}
              noValidate
              className={cn(
                'flex min-h-0 flex-1 flex-col overflow-hidden',
                state.activeTab !== 'details' && 'hidden'
              )}
            >
              {isLarge ? (
                <ResizablePanelGroup orientation="horizontal" className="flex-1 overflow-hidden">
                  <ResizablePanel defaultSize="70%" minSize="400px">
                    <div className="h-full overflow-y-auto overscroll-contain p-4 pr-2">
                      <div className="space-y-3 pb-40">{leftColumn}</div>
                    </div>
                  </ResizablePanel>
                  <ResizableHandle withHandle />
                  {/* Wide enough for an amount: narrower, the totals broke
                      over several lines, a digit or two on each. */}
                  <ResizablePanel defaultSize="30%" minSize="330px">
                    <div className="h-full overflow-y-auto overscroll-contain p-4 pl-2">
                      <div className="space-y-3 pb-40">{rightColumn}</div>
                    </div>
                  </ResizablePanel>
                </ResizablePanelGroup>
              ) : (
                <div className="flex-1 overflow-y-auto overscroll-contain p-4">
                  <div className="space-y-3 pb-40">
                    {leftColumn}
                    {rightColumn}
                  </div>
                </div>
              )}
            </form>

            {state.activeTab === 'images' && (
              <div className="flex-1 overflow-y-auto overscroll-contain p-4">
                <div className="mx-auto max-w-4xl pb-40">
                  <QuoteImagesManager
                    quoteId={quote.id}
                    initialImages={imageAttachments}
                    maxImages={maxImages}
                  />
                </div>
              </div>
            )}

            {state.activeTab === 'documents' && (
              <div className="flex-1 overflow-y-auto overscroll-contain p-4">
                <div className="mx-auto max-w-4xl pb-40">
                  <QuoteDocumentsManager
                    quoteId={quote.id}
                    initialDocuments={documentAttachments}
                    maxDocuments={maxDocuments}
                  />
                </div>
              </div>
            )}

            <LaborPresetPickerDialog
              open={showPresetPicker}
              onOpenChange={setShowPresetPicker}
              laborPresets={laborPresets}
              onSelectPreset={handleSelectPreset}
            />

            {/* Dialogs */}
            <PdfPreviewDialog
              open={showPdfPreview}
              onOpenChange={setShowPdfPreview}
              url={`/api/protected/quotes/${quote.id}/pdf`}
            />

            <SendDocumentDialog
              open={state.showEmailDialog}
              onOpenChange={state.setShowEmailDialog}
              kind="quote"
              documentId={quote.id}
              shareUrl={
                quote.publicToken
                  ? `${typeof window !== 'undefined' ? window.location.origin : ''}/share/quote/${organizationId}/${quote.publicToken}`
                  : null
              }
              customer={quote.customer}
              sendEmail={(email, message, attachPdf) =>
                sendQuoteEmail({ quoteId: quote.id, recipientEmail: email, message, attachPdf })
              }
              onSent={handleQuoteSent}
            />

            <QuoteShareDialog
              open={state.showShareDialog}
              onOpenChange={state.setShowShareDialog}
              quoteId={quote.id}
              organizationId={organizationId}
              initialToken={quote.publicToken}
              onSent={handleQuoteSent}
            />

            {typedVehicle && (
              <ConvertTypedQuoteDialog
                open={state.showConvertDialog}
                onOpenChange={state.setShowConvertDialog}
                quoteId={quote.id}
                vehicle={typedVehicle}
                customer={state.selectedCustomer}
                currencyCode={currencyCode}
                distanceUnit={distanceUnit}
                leftOutCount={leftOutCount}
                // A refused save stops the conversion: going on would convert
                // what the database held, and the edit on screen would be lost.
                saveFirst={async () => !state.hasUnsavedChanges || (await state.saveNow())}
              />
            )}
            <Dialog
              open={state.showConvertDialog && !typedVehicle}
              onOpenChange={state.setShowConvertDialog}
            >
              <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
                <DialogHeader>
                  <DialogTitle>{t('page.convertTitle')}</DialogTitle>
                </DialogHeader>
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    {t('page.convertChoiceDescription')}
                  </p>
                  <VehicleCombobox
                    value={state.convertVehicleId}
                    initialVehicle={
                      addedVehicle?.id === state.convertVehicleId
                        ? addedVehicle
                        : state.selectedVehicle
                    }
                    placeholder={t('details.selectVehicle')}
                    noneLabel={t('details.none')}
                    onChange={(id) => state.setConvertVehicleId(id)}
                    footer={
                      canAddVehicle
                        ? (close, search) => (
                            <AddFromSearch
                              label={newVehicleLabel(plateFromSearch(search))}
                              onClick={() => {
                                close()
                                setNewVehicle(plateFromSearch(search))
                              }}
                            />
                          )
                        : undefined
                    }
                  />
                  <ConvertTargetChoice
                    state={state.targets}
                    showNone={!!state.convertVehicleId}
                    currencyCode={currencyCode}
                    distanceUnit={distanceUnit}
                    leftOutCount={leftOutCount}
                  />
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      onClick={state.handleConvert}
                      disabled={
                        state.converting ||
                        !state.convertVehicleId ||
                        (targets.convertMode === 'existing' &&
                          (!targets.convertTargetId ||
                            targets.loadingConvertConflicts ||
                            targets.convertConflictsUnresolved))
                      }
                    >
                      {state.converting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      {targets.convertMode === 'existing'
                        ? t('page.convertAdd')
                        : t('page.convert')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => state.setShowConvertDialog(false)}
                    >
                      {t('page.cancel')}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>

            {/* A quote is often the first thing a new customer gets, before
                their car is on file. It is added from the conversion, which
                cannot go on without one. */}
            <VehicleForm
              open={newVehicle !== null}
              onOpenChange={(next) => {
                if (!next) setNewVehicle(null)
              }}
              defaultCustomerId={state.selectedCustomer?.id}
              defaultCustomer={state.selectedCustomer}
              initialPlate={newVehicle ?? ''}
              onCreated={(created) => {
                setAddedVehicle(created)
                state.setConvertVehicleId(created.id)
              }}
            />

            <LeaveUnsavedDialog
              open={state.blockedLeave !== null}
              reason={state.blockedLeave?.reason ?? null}
              onStay={state.stayOnPage}
              onLeave={state.leaveWithoutSaving}
            />
          </div>
        </WorkshopTaxOfferProvider>
      </LineTaxProvider>
    </ShopFeeProvider>
  )
}
