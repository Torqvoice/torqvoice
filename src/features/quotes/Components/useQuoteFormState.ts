'use client'

import { Trash2 } from 'lucide-react'
import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { arrayMove } from '@dnd-kit/sortable'
import { toast } from 'sonner'
import { useFormatter, useTranslations } from 'next-intl'
import { roundMoney } from '@/lib/money'
import type { ActionResult } from '@/lib/with-auth'
import { LINE_TOTAL_MAX, QUANTITY_MAX, READING_MAX, UNIT_PRICE_MAX } from '@/lib/input-limits'
import { LINE_ERROR_SELECTOR, useFieldErrorText } from '@/components/field-errors'
import { findQuoteLineProblem } from '@/features/quotes/Lib/validateQuoteLines'
import { useSaveBeforeLeaving } from '@/hooks/use-save-before-leaving'
import { useGlassModal } from '@/components/glass-modal'
import { useConfirm } from '@/components/confirm-dialog'
import { useDateSettings } from '@/components/date-settings-context'
import {
  updateQuote,
  updateQuoteStatus,
  deleteQuote,
  convertQuoteToServiceRecord,
  addQuoteToServiceRecord,
} from '@/features/quotes/Actions/quoteActions'
import { SETTLED_STATUSES } from '@/features/quotes/Lib/quoteStatus'
import { acknowledgeQuoteResponse } from '@/features/quotes/Actions/quoteResponseActions'
import { calculateTotals, discountAmountFor, storedTaxableSubtotal } from '@/lib/tax'
import {
  TAX_APPLIES_TO_ALL,
  type TaxApplies,
  type TaxableShare,
  taxableLaborTotal,
  taxablePartsTotal,
} from '@/lib/taxable-lines'
import { zonedDateInput } from '@/lib/timezone'
import { parseTaxComponents } from '@/lib/tax-components'
import { normalizeWarranty, WARRANTY_NONE, type WarrantyFields } from '@/lib/warranty'
import { useDeferredCommit } from '@/hooks/use-deferred-commit'
import {
  recalculateShopFeeLines,
  shopFeeLinesLast,
  type ShopFeeConfig,
} from '@/features/settings/Lib/shopFee'
import {
  isPriceOverridden,
  lineTotal,
  type PricingSettings,
  repricePartRow,
  savedLineFollowsTiers,
} from '@/features/inventory/Lib/partPricing'
import type { QuoteRecord, QuotePartInput, QuoteLaborInput } from './quote-page-types'
import { laborRateFor } from '@/features/customers/Lib/laborRate'
import { emptyPart, makeEmptyLabor, makeEmptyService } from './quote-page-types'
import { useConvertTargets } from './useConvertTargets'
import { useTypedVehicleCheck } from './TypedVehicleFields'
import { useTypedVehicleState } from './useTypedVehicleState'
import type { CustomFieldsSave } from '@/features/custom-fields/Components/CustomFieldsForm'

interface SelectedVehicle {
  id: string
  make: string
  model: string
  year: number
  licensePlate: string | null
  customerId: string | null
  customer: { id: string; name: string } | null
}

interface SelectedCustomer {
  id: string
  name: string
  company: string | null
  /** The hourly rate agreed with them; null follows the workshop's. */
  laborRate?: number | null
}

export function useQuoteFormState({
  quote,
  currencyCode,
  defaultTaxRate,
  taxEnabled,
  defaultLaborRate,
  locked = false,
  shopFee = null,
  taxApplies = TAX_APPLIES_TO_ALL,
  partsPricing,
  t,
}: {
  quote: QuoteRecord
  currencyCode: string
  defaultTaxRate: number
  taxEnabled: boolean
  defaultLaborRate: number
  /** A locked quote refuses saves, so it must not queue one. */
  locked?: boolean
  /** The workshop's shop fee; a percentage one is re-priced as lines change. */
  shopFee?: ShopFeeConfig | null
  /** What a line that has not chosen is taxed as: the workshop's rule for its kind. */
  taxApplies?: TaxApplies
  /** The workshop's parts markup, which a new line starts from. */
  partsPricing?: PricingSettings
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: (key: string, values?: any) => string
}) {
  const router = useRouter()
  const modal = useGlassModal()
  const confirm = useConfirm()
  // A line's figures are refused in the work order's own words.
  const tService = useTranslations('service')
  const { number: formatNumber } = useFormatter()
  const tCommon = useTranslations('common')
  const fieldErrorText = useFieldErrorText()

  // Tab state
  const [activeTab, setActiveTab] = useState<'details' | 'images' | 'documents'>('details')

  // Form state
  const [saving, setSaving] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [status, setStatus] = useState(quote.status)
  /**
   * A status picked here and not yet saved. A save sends no other: the page may
   * hold one from before the customer answered, or before the quote was
   * converted in another tab.
   */
  const pickedStatusRef = useRef<string | null>(null)
  // The customer can answer while the quote is open. A refresh brings the new
  // status in as a prop, and the page has to show it rather than the status it
  // was opened with; a status chosen here and not yet saved is left alone.
  useEffect(() => {
    pickedStatusRef.current = null
    setStatus(quote.status)
  }, [quote.status])
  const [customerId, setCustomerId] = useState(quote.customer?.id || '')
  const [vehicleId, setVehicleId] = useState(quote.vehicle?.id || '')
  const [partItems, setPartItems] = useState<QuotePartInput[]>(
    quote.partItems.map((p) => ({
      partNumber: p.partNumber || '',
      name: p.name,
      quantity: p.quantity,
      unit: p.unit ?? null,
      category: p.category ?? null,
      unitCost: p.unitCost ?? 0,
      markupPercent: p.markupPercent ?? 0,
      costTaxPercent: p.costTaxPercent ?? null,
      unitPrice: p.unitPrice,
      total: p.total,
      excluded: p.excluded ?? false,
      // The line's own answer; left out, a save would let the workshop's
      // default overwrite what had been chosen.
      taxable: p.taxable,
      inventoryPartId: p.inventoryPartId ?? null,
      // Evaluated once, on settled values from the database; see
      // isPriceOverridden for why it must not be recomputed while typing.
      priceOverridden: isPriceOverridden({
        unitCost: p.unitCost ?? 0,
        markupPercent: p.markupPercent ?? 0,
        unitPrice: p.unitPrice,
      }),
      ...(savedLineFollowsTiers(
        {
          unitCost: p.unitCost ?? 0,
          markupPercent: p.markupPercent ?? 0,
          unitPrice: p.unitPrice,
          inventoryPartId: p.inventoryPartId,
        },
        partsPricing?.markupTiers
      )
        ? { markupFollowsTiers: true }
        : {}),
    }))
  )
  const { schedule: scheduleCommit, cancel: cancelCommit } = useDeferredCommit()
  const [laborItems, setLaborItems] = useState<QuoteLaborInput[]>(
    shopFeeLinesLast(quote.laborItems).map((l) => ({
      description: l.description,
      hours: l.hours,
      rate: l.rate,
      total: l.total,
      pricingType: (l.pricingType as 'hourly' | 'service' | 'shopFee') || 'hourly',
      excluded: l.excluded ?? false,
      taxable: l.taxable,
    }))
  )
  const [taxRate, setTaxRate] = useState(quote.taxRate ?? defaultTaxRate)
  const [taxInclusive] = useState<boolean>(quote.taxInclusive ?? false)
  // The split the quote was created with; the server re-derives the
  // amounts from it on every save.
  const [taxComponentDefinitions] = useState(() => parseTaxComponents(quote.taxComponents))
  const [discountType, setDiscountType] = useState<string>(quote.discountType || 'none')
  const [discountValue, setDiscountValue] = useState(quote.discountValue ?? 0)
  const [description, setDescription] = useState(quote.description || '')
  const [notes, setNotes] = useState(quote.notes || '')
  // One value, because the four move together; see the work order's editor.
  const [warranty, setWarrantyState] = useState<WarrantyFields>(() => normalizeWarranty(quote))

  // Dialog state
  const [showEmailDialog, setShowEmailDialog] = useState(false)
  const [showShareDialog, setShowShareDialog] = useState(false)
  const [showConvertDialog, setConvertDialogOpen] = useState(false)
  const [convertVehicleId, setConvertVehicleId] = useState(quote.vehicle?.id || '')
  // Opens on the vehicle the quote has now, which is the one the dialog names:
  // it may have been picked or changed since the page was opened.
  const setShowConvertDialog = (open: boolean) => {
    if (open) setConvertVehicleId(vehicleId)
    setConvertDialogOpen(open)
  }
  const [converting, setConverting] = useState(false)
  const targets = useConvertTargets({
    quoteId: quote.id,
    open: showConvertDialog,
    vehicleId: convertVehicleId,
  })
  const {
    convertMode,
    convertTargetId,
    loadingConvertConflicts,
    convertConflictsUnresolved,
    convertResolutions,
  } = targets
  const [resolving, setResolving] = useState(false)

  // The day the quote is valid until, as the workshop's calendar has it. The
  // server reads the saved field in the workshop's zone, so the field has to
  // be filled in that zone too. Filled from the UTC date instead, every save
  // east of UTC moved the date a day earlier: a quote valid until the 19th
  // was sent out valid until the 17th after two saves.
  const { timezone } = useDateSettings()
  const [defaultValidDate] = useState(() =>
    quote.validUntil ? zonedDateInput(new Date(quote.validUntil), timezone) : ''
  )

  // Track selected vehicle/customer for display (initial from quote data)
  const [selectedVehicle, setSelectedVehicle] = useState<SelectedVehicle | null>(
    quote.vehicle
      ? {
          id: quote.vehicle.id,
          make: quote.vehicle.make,
          model: quote.vehicle.model,
          year: quote.vehicle.year,
          licensePlate: quote.vehicle.licensePlate,
          // The vehicle's own owner, who may be nobody yet.
          customerId: quote.vehicle.customerId,
          customer: quote.customer ? { id: quote.customer.id, name: quote.customer.name } : null,
        }
      : null
  )
  const [selectedCustomer, setSelectedCustomer] = useState<SelectedCustomer | null>(
    quote.customer
      ? {
          id: quote.customer.id,
          name: quote.customer.name,
          company: quote.customer.company,
          laborRate: quote.customer.laborRate,
        }
      : null
  )

  // What a new labor line starts at, following the customer as picked here.
  const laborRate = laborRateFor(selectedCustomer, defaultLaborRate)

  // Unsaved changes tracking & autosave
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  // Read through a ref by code that awaits a save and must know its outcome.
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges)
  hasUnsavedChangesRef.current = hasUnsavedChanges
  /**
   * Counts edits. A save clears the unsaved mark only when no edit was made
   * while it ran: the fields stay editable during a save, and an edit the
   * save did not carry must still be saved before the page is left.
   */
  const editRevisionRef = useRef(0)
  /**
   * True for the one save the autosave timer starts. The person is typing
   * somewhere on the page then, so a refusal is said without taking the
   * focus away from them; a save they asked for takes them to the field.
   */
  const autosaveRunRef = useRef(false)
  /** Why the last save failed, for the dialog that holds a link back. */
  const lastSaveErrorRef = useRef<string | null>(null)
  /** True while a link waits on its save: a failure goes into that dialog. */
  const leavingRef = useRef(false)
  const [showSaved, setShowSaved] = useState(false)
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isSavingRef = useRef(false)

  // Custom fields save callback ref
  const customFieldsSaveRef = useRef<CustomFieldsSave | null>(null)

  const onCustomFieldsReady = useCallback((save: CustomFieldsSave) => {
    customFieldsSaveRef.current = save
  }, [])

  const markDirty = useCallback(() => {
    // A locked quote cannot be saved, so nothing may queue an autosave that
    // the server will only refuse five seconds later.
    if (locked) return
    editRevisionRef.current += 1
    hasUnsavedChangesRef.current = true
    setHasUnsavedChanges(true)
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    autosaveTimer.current = setTimeout(() => {
      if (!isSavingRef.current && formRef.current) {
        autosaveRunRef.current = true
        formRef.current.requestSubmit()
      }
    }, 5000)
  }, [locked])

  // A vehicle typed on this quote, instead of a saved one.
  const checkTyped = useTypedVehicleCheck()
  const typed = useTypedVehicleState({
    quote,
    vehicleId,
    setVehicleId,
    selectedVehicle,
    setSelectedVehicle,
    markDirty,
  })

  const setWarranty = useCallback(
    (next: WarrantyFields) => {
      setWarrantyState(next)
      markDirty()
    },
    [markDirty]
  )

  // A locked quote refuses a save, so its status is written on its own the
  // moment it is chosen. The server still refuses a status that would release
  // the lock, which is the owner-or-admin unlock by another route.
  const [changingStatus, setChangingStatus] = useState(false)
  const changeStatus = async (next: string) => {
    // The select also reports a value when the status changes under it, as
    // an empty string when no option matches; neither is somebody choosing.
    if (!next || next === status) return
    if (!locked) {
      pickedStatusRef.current = next
      setStatus(next)
      markDirty()
      return
    }
    const previous = status
    setStatus(next)
    setChangingStatus(true)
    const result = await updateQuoteStatus(quote.id, next)
    setChangingStatus(false)
    if (result.success) {
      router.refresh()
    } else {
      setStatus(previous)
      toast.error(result.error || t('page.failedSave'))
    }
  }

  // When the lock engages mid-session, a save already queued can only be
  // refused, and "Unsaved changes" would offer one that can never complete.
  useEffect(() => {
    if (!locked) return
    if (autosaveTimer.current) {
      clearTimeout(autosaveTimer.current)
      autosaveTimer.current = null
    }
    hasUnsavedChangesRef.current = false
    setHasUnsavedChanges(false)
  }, [locked])

  useEffect(() => {
    return () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!hasUnsavedChanges) return
    const handler = (e: BeforeUnloadEvent) => {
      // Read live: "Leave without saving" drops the edits and goes in the
      // same moment, before this listener is taken down.
      if (!hasUnsavedChangesRef.current) return
      e.preventDefault()
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [hasUnsavedChanges])

  // Calculations
  // Each line to the cent first, as the save stores it (quoteSchema), so the
  // subtotal is what the stored lines add up to, as on a work order.
  const partsSubtotal = useMemo(
    () =>
      roundMoney(partItems.reduce((sum, p) => (p.excluded ? sum : sum + roundMoney(p.total)), 0)),
    [partItems]
  )
  const laborSubtotal = useMemo(
    () =>
      roundMoney(laborItems.reduce((sum, l) => (l.excluded ? sum : sum + roundMoney(l.total)), 0)),
    [laborItems]
  )
  // A percentage shop fee follows the lines the customer is being quoted for.
  // A fee that moved is a change to save, or the PDF would print the old one.
  useEffect(() => {
    if (locked) return
    const next = recalculateShopFeeLines(laborItems, partsSubtotal, shopFee)
    if (next === laborItems) return
    setLaborItems(next)
    markDirty()
  }, [laborItems, partsSubtotal, shopFee, locked, markDirty])

  const subtotal = roundMoney(partsSubtotal + laborSubtotal)
  const discountAmount = discountAmountFor(subtotal, discountType, discountValue)
  // The tax is charged on the taxable lines the customer kept. A line says
  // whether it is taxed, and one that has not been asked follows the
  // workshop's rule for its kind; the server settles it the same way.
  // Each line to the cent here too, or the taxed share is summed from other
  // figures than the subtotal (3 x 2.5 h at 19.99: 149.94 against 149.93).
  const taxableParts = taxablePartsTotal(
    partItems.filter((p) => !p.excluded).map((p) => ({ ...p, total: roundMoney(p.total) })),
    taxApplies
  )
  const taxableLabor = taxableLaborTotal(
    laborItems.filter((l) => !l.excluded).map((l) => ({ ...l, total: roundMoney(l.total) })),
    taxApplies
  )
  const taxableSubtotal = storedTaxableSubtotal(subtotal, taxableParts + taxableLabor)
  const {
    taxAmount,
    totalAmount,
    components: taxComponents,
    taxableAmount,
  } = calculateTotals({
    subtotal,
    discountAmount,
    taxRate,
    taxInclusive,
    components: taxComponentDefinitions,
    taxableSubtotal,
  })
  /** How much of each figure is taxed; null while every counted line is. */
  const taxableShare: TaxableShare | null =
    taxableSubtotal === null
      ? null
      : { parts: taxableParts, labor: taxableLabor, subtotal: taxableSubtotal, taxableAmount }

  // Cost, markup and price stay consistent with each other; repricePartRow
  // owns which of them moves, and work order parts use the same rules.
  const updatePart = useCallback(
    (
      index: number,
      field: keyof QuotePartInput,
      value: string | number | boolean | null,
      options: { commit?: boolean } = {}
    ) => {
      // Any edit ends the wait on the previous one.
      cancelCommit()
      setPartItems((prev) => {
        const updated = [...prev]
        const part = { ...updated[index], [field]: value }
        if (field === 'unitCost' || field === 'markupPercent' || field === 'unitPrice') {
          const priced = repricePartRow(part, field, {
            ...options,
            markupTiers: partsPricing?.markupTiers,
          })
          part.unitPrice = priced.unitPrice
          part.markupPercent = priced.markupPercent
          part.priceOverridden = priced.priceOverridden
          part.markupFollowsTiers = priced.markupFollowsTiers
        }
        if (
          field === 'quantity' ||
          field === 'unitPrice' ||
          field === 'unitCost' ||
          field === 'markupPercent'
        ) {
          part.total = lineTotal(part.quantity, part.unitPrice)
        }
        updated[index] = part
        return updated
      })

      // A cost typed under a hand-set price restates the margin once typing
      // stops, so it lands on its own without needing the field to be left.
      if (field === 'unitCost' && !options.commit) {
        scheduleCommit(() =>
          setPartItems((prev) => {
            const row = prev[index]
            if (!row?.priceOverridden) return prev
            const updated = [...prev]
            updated[index] = { ...row, ...repricePartRow(row, 'unitCost', { commit: true }) }
            return updated
          })
        )
      }

      markDirty()
    },
    [markDirty, cancelCommit, scheduleCommit, partsPricing]
  )

  const updateLabor = useCallback(
    (index: number, field: keyof QuoteLaborInput, value: string | number | boolean) => {
      setLaborItems((prev) => {
        const updated = [...prev]
        const labor = { ...updated[index], [field]: value }
        if (field === 'hours' || field === 'rate')
          labor.total = roundMoney(Number(labor.hours) * Number(labor.rate))
        updated[index] = labor
        return updated
      })
      markDirty()
    },
    [markDirty]
  )

  const addPart = useCallback(() => {
    setPartItems((prev) => [...prev, emptyPart(partsPricing)])
    markDirty()
  }, [markDirty, partsPricing])

  const addLabor = useCallback(() => {
    setLaborItems((prev) => [...prev, makeEmptyLabor(laborRate)])
    markDirty()
  }, [laborRate, markDirty])

  const addService = useCallback(() => {
    setLaborItems((prev) => [...prev, makeEmptyService()])
    markDirty()
  }, [markDirty])

  const addLaborBulk = useCallback(
    (items: QuoteLaborInput[]) => {
      setLaborItems((prev) => [...prev, ...items])
      markDirty()
    },
    [markDirty]
  )

  const addPartBulk = useCallback(
    (items: QuotePartInput[]) => {
      setPartItems((prev) => [...prev, ...items])
      markDirty()
    },
    [markDirty]
  )

  // A dragged line is an edit like any other: it is saved, and the quote's
  // documents list the lines in this order.
  const movePart = useCallback(
    (from: number, to: number) => {
      setPartItems((prev) => arrayMove(prev, from, to))
      markDirty()
    },
    [markDirty]
  )

  const moveLabor = useCallback(
    (from: number, to: number) => {
      setLaborItems((prev) => arrayMove(prev, from, to))
      markDirty()
    },
    [markDirty]
  )

  const deletePart = useCallback(
    (index: number) => {
      setPartItems((prev) => prev.filter((_, j) => j !== index))
      markDirty()
    },
    [markDirty]
  )

  const deleteLabor = useCallback(
    (index: number) => {
      setLaborItems((prev) => prev.filter((_, j) => j !== index))
      markDirty()
    },
    [markDirty]
  )

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    // currentTarget is nulled once the event has finished dispatching, which
    // happens during the custom-fields await below. Read the form now.
    const form = e.currentTarget
    // Whether the autosave timer started this save, read once and spent.
    const autosave = autosaveRunRef.current
    autosaveRunRef.current = false
    if (isSavingRef.current) return
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    // This save's answer, not an earlier one's (see saveNow).
    lastSaveErrorRef.current = null
    // Saving from here on, the custom fields included: whoever waits for this
    // save (a link held back, the PDF) must not take that first step for the end.
    isSavingRef.current = true
    // A save a link is waiting on says why it failed in the dialog that holds
    // the link, not in a toast or an error box on top of it.
    const failed = (message: string, show: () => void) => {
      lastSaveErrorRef.current = message
      if (!leavingRef.current) show()
    }
    // A save asked for from the Images or Documents tab is taken to the field
    // at fault, which is on Details.
    const showField = (selector?: string) => {
      setActiveTab('details')
      const focus = () => selector && form.querySelector<HTMLElement>(selector)?.focus()
      if (activeTab === 'details') focus()
      else requestAnimationFrame(focus)
    }

    // Validate and save custom fields before saving; a locked quote saves nothing.
    if (!locked && customFieldsSaveRef.current) {
      try {
        // A save the person asked for takes them to the first field at
        // fault; an autosave marks it and leaves them where they are typing.
        const outcome = await customFieldsSaveRef.current({ reveal: !autosave })
        if (!outcome.valid) {
          isSavingRef.current = false
          // Nothing of the quote was saved, and the message says so and names
          // the fields by the workshop's own labels. The server's own words
          // instead when it refused the whole save (the quote locked since
          // the page was opened).
          const message =
            outcome.error ??
            t(
              outcome.problem === 'invalid'
                ? 'page.customFieldsNotValid'
                : 'page.customFieldsMissing',
              { fields: (outcome.fields ?? []).join(', ') }
            )
          failed(message, () => toast.error(message))
          if (!autosave) showField()
          return
        }
      } catch (err) {
        console.error('Custom fields save error:', err)
        isSavingRef.current = false
        const message = t('page.customFieldsSaveFailed')
        failed(message, () => toast.error(message))
        return
      }
    }

    // The form carries noValidate, as the work order's does, so a missing
    // title is said here instead of by the browser.
    const title = new FormData(form).get('title') as string
    if (!locked && !title?.trim()) {
      isSavingRef.current = false
      const message = t('page.titleMissing')
      failed(message, () => toast.error(message))
      if (!autosave) showField('[name="title"]')
      return
    }

    // A figure the server would refuse is said now, in the work order's words,
    // and the cursor put on the first marked field (see partLineIssues),
    // unless this is an autosave and the person is typing somewhere.
    const lineProblem = locked ? null : findQuoteLineProblem(partItems, laborItems)
    if (lineProblem) {
      isSavingRef.current = false
      const message = tService(`page.problems.${lineProblem}`, {
        quantity: formatNumber(QUANTITY_MAX),
        price: formatNumber(UNIT_PRICE_MAX),
        total: formatNumber(LINE_TOTAL_MAX),
        reading: formatNumber(READING_MAX),
      })
      failed(message, () => toast.error(message))
      const unnamed = lineProblem === 'partName' || lineProblem === 'laborDescription'
      if (!autosave) showField(unnamed ? 'textarea[aria-invalid="true"]' : LINE_ERROR_SELECTOR)
      return
    }

    // What the save says about the vehicle: the one typed, the one picked, or
    // that it was taken off. Until it is one of those, nothing, and the quote
    // keeps the vehicle it has: half-filled boxes, and a list somebody is
    // still looking through, are not an answer.
    const vehicleFields = typed.vehicle
      ? { vehicleId: '', typedVehicle: typed.vehicle }
      : vehicleId
        ? { vehicleId, typedVehicle: null }
        : typed.cleared
          ? { vehicleId: '', typedVehicle: null }
          : {}
    const vehicleLeftOut =
      !locked && typed.incomplete && typed.draft ? checkTyped(typed.draft).errors : null

    setSaving(true)
    try {
      const formData = new FormData(form)
      const revision = editRevisionRef.current
      const pickedStatus = pickedStatusRef.current
      // Taking a quote on from its answer is updateQuoteStatus's to do; the
      // save itself leaves such a quote's status alone.
      const settled = (SETTLED_STATUSES as string[]).includes(quote.status)
      const saved = await updateQuote({
        id: quote.id,
        title,
        // Emptied fields go as '' (and a removed discount as 'none') so the
        // update action clears them; undefined would leave the old value.
        description,
        ...(pickedStatus && !settled ? { status: pickedStatus } : {}),
        validUntil: (formData.get('validUntil') as string | null) ?? '',
        customerId,
        ...vehicleFields,
        notes,
        partItems: partItems.filter((p) => p.name.trim()),
        laborItems: shopFeeLinesLast(laborItems.filter((l) => l.description.trim())),
        subtotal,
        taxRate,
        taxInclusive,
        taxAmount,
        discountType,
        discountValue,
        discountAmount,
        totalAmount,
        // Cleared fields go as 'none', 0 and '' for the same reason as above.
        warrantyStatus: warranty.warrantyStatus ?? WARRANTY_NONE,
        warrantyMonths: warranty.warrantyMonths ?? 0,
        warrantyMileage: warranty.warrantyMileage ?? 0,
        warrantyNotes: warranty.warrantyNotes ?? '',
      })
      // After the fields: a status that locks the quote would refuse them.
      const result: ActionResult<unknown> =
        saved.success && pickedStatus && settled
          ? await updateQuoteStatus(quote.id, pickedStatus)
          : saved
      if (result.success && pickedStatusRef.current === pickedStatus) pickedStatusRef.current = null
      if (result.success && editRevisionRef.current !== revision) {
        // Edited while this save ran: still unsaved, and the autosave that
        // edit queued (or a link waiting to leave) saves it next.
        router.refresh()
      } else if (result.success && vehicleLeftOut) {
        // Everything but the vehicle is saved, and the boxes are still to be
        // finished: unsaved, so leaving or converting does not lose them. An
        // autosave does not say so to somebody in the middle of typing.
        const message = Object.values(vehicleLeftOut)[0] ?? t('page.failedSave')
        lastSaveErrorRef.current = message
        if (!autosave) {
          typed.showErrors(vehicleLeftOut)
          showField()
          failed(message, () => toast.error(message))
        }
        router.refresh()
      } else if (result.success) {
        hasUnsavedChangesRef.current = false
        setHasUnsavedChanges(false)
        if (savedTimerRef.current) clearTimeout(savedTimerRef.current)
        setShowSaved(true)
        savedTimerRef.current = setTimeout(() => setShowSaved(false), 2000)
        router.refresh()
      } else {
        // What the schema refused, in the person's language and named by the
        // section it is in ("Parts: Must be 100,000 or less."), not zod's English.
        const message = result.fieldErrors?.length
          ? result.fieldErrors
              .map((error) => {
                const problem = fieldErrorText(error)
                const [head] = error.field.split('.')
                const label =
                  head === 'partItems'
                    ? tService('parts.title')
                    : head === 'laborItems'
                      ? tService('labor.title')
                      : null
                return label ? tCommon('fieldErrors.withLabel', { label, problem }) : problem
              })
              .join(' ')
          : result.error || t('page.failedSave')
        failed(message, () => modal.open('error', 'Error', message))
      }
    } catch (err) {
      console.error('Quote save error:', err)
      const message = t('page.failedSave')
      failed(message, () => modal.open('error', 'Error', message))
    } finally {
      // Whatever happened, the save button must stop spinning.
      isSavingRef.current = false
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    const ok = await confirm({
      title: t('page.deleteTitle'),
      description: t('page.deleteDescription'),
      confirmLabel: t('page.delete'),
      icon: Trash2,
      destructive: true,
    })
    if (!ok) return
    const result = await deleteQuote(quote.id)
    if (result.success) {
      router.push('/quotes')
      router.refresh()
    } else {
      modal.open('error', 'Error', result.error || t('page.failedDelete'))
    }
  }

  /**
   * Saves now and says whether it went through. A save refused (a line past
   * the limits, a custom field missing, the server saying no) has already
   * said why; whatever waited on it (convert, the PDF, sending) stops there
   * rather than going on with what the database held before the edit.
   */
  const saveNow = async (): Promise<boolean> => {
    if (!formRef.current) return false
    const settled = () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (!isSavingRef.current) return resolve()
          setTimeout(check, 50)
        }
        setTimeout(check, 50)
      })
    // An autosave already under way is the save; its answer is the answer.
    if (isSavingRef.current) {
      await settled()
      return lastSaveErrorRef.current === null
    }
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    formRef.current.requestSubmit()
    await settled()
    return lastSaveErrorRef.current === null
  }

  // Leaving by a link, a shortcut or the search palette saves first. The
  // autosave waits five seconds after the last edit, and until this guard an
  // edit made inside that window was dropped without a word when the page
  // was left. A save that fails holds the link and asks: stay, or leave
  // without the unsaved changes.
  const { blockedLeave, stayOnPage, leaveWithoutSaving } = useSaveBeforeLeaving({
    active: hasUnsavedChanges,
    isDirty: () => hasUnsavedChangesRef.current,
    isSaving: () => isSavingRef.current,
    save: saveNow,
    lastErrorRef: lastSaveErrorRef,
    leavingRef,
    discard: () => {
      if (autosaveTimer.current) {
        clearTimeout(autosaveTimer.current)
        autosaveTimer.current = null
      }
      hasUnsavedChangesRef.current = false
      setHasUnsavedChanges(false)
    },
  })

  const handleDownloadPDF = async () => {
    if (hasUnsavedChanges && !(await saveNow())) return
    setDownloading(true)
    try {
      const res = await fetch(`/api/protected/quotes/${quote.id}/pdf`)
      if (!res.ok) throw new Error(t('page.failedPdf'))
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `quote-${quote.quoteNumber || quote.id}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      modal.open('error', 'Error', t('page.failedPdf'))
    }
    setDownloading(false)
  }

  const handleConvert = async () => {
    // A refused save stops the conversion: going on would convert what the
    // database held, and the edit on screen would be lost with no word.
    if (hasUnsavedChanges && !(await saveNow())) return
    if (!convertVehicleId) {
      modal.open('error', 'Error', t('page.selectVehicle'))
      return
    }
    const addToExisting = convertMode === 'existing'
    if (addToExisting && !convertTargetId) {
      modal.open('error', 'Error', t('page.convertSelectWorkOrder'))
      return
    }
    if (addToExisting && (loadingConvertConflicts || convertConflictsUnresolved)) {
      modal.open('error', 'Error', t('page.convertConflicts.unanswered'))
      return
    }
    setConverting(true)
    const result = addToExisting
      ? await addQuoteToServiceRecord(
          quote.id,
          convertVehicleId,
          convertTargetId,
          convertResolutions
        )
      : await convertQuoteToServiceRecord(quote.id, convertVehicleId)
    if (result.success && result.data) {
      // The job kept its own Reference / PO over the quote's: said, with both.
      const kept = 'referenceKept' in result.data ? result.data.referenceKept : null
      if (kept) {
        toast.info(t('page.convertReferenceKept', { job: kept.job, quote: kept.quote }), {
          duration: 15000,
        })
      }
      router.push(`/vehicles/${convertVehicleId}/service/${result.data.id}`)
      router.refresh()
    } else {
      modal.open('error', 'Error', result.error || t('page.failedConvert'))
    }
    setConverting(false)
  }

  const handleResolveResponse = async () => {
    setResolving(true)
    const result = await acknowledgeQuoteResponse(quote.id)
    if (result.success) {
      // A change request goes back to draft; an acceptance keeps its status.
      if (result.data) setStatus(result.data.status)
      toast.success(t('page.responseResolved'))
      router.refresh()
    }
    setResolving(false)
  }

  return {
    // Tab
    activeTab,
    setActiveTab,
    // Form state
    saving,
    downloading,
    status,
    setStatus,
    customerId,
    setCustomerId,
    vehicleId,
    setVehicleId,
    partItems,
    laborItems,
    taxRate,
    setTaxRate,
    taxEnabled,
    taxInclusive,
    taxComponents,
    discountType,
    setDiscountType,
    discountValue,
    setDiscountValue,
    description,
    setDescription,
    notes,
    setNotes,
    warranty,
    setWarranty,
    // Dialogs
    showEmailDialog,
    setShowEmailDialog,
    showShareDialog,
    setShowShareDialog,
    showConvertDialog,
    setShowConvertDialog,
    convertVehicleId,
    setConvertVehicleId,
    converting,
    ...targets,
    targets,
    typed,
    resolving,
    changeStatus,
    changingStatus,
    defaultValidDate,
    // Unsaved
    hasUnsavedChanges,
    /** Whether edits are still unsaved, read at the moment of the call. */
    isDirty: () => hasUnsavedChangesRef.current,
    showSaved,
    formRef,
    // Computed
    partsSubtotal,
    taxableShare,
    laborSubtotal,
    subtotal,
    discountAmount,
    taxAmount,
    totalAmount,
    selectedVehicle,
    setSelectedVehicle,
    selectedCustomer,
    setSelectedCustomer,
    laborRate,
    // Callbacks
    markDirty,
    onCustomFieldsReady,
    updatePart,
    updateLabor,
    addPart,
    addPartBulk,
    addLabor,
    addService,
    addLaborBulk,
    deletePart,
    deleteLabor,
    movePart,
    moveLabor,
    handleSubmit,
    handleDelete,
    handleDownloadPDF,
    handleConvert,
    handleResolveResponse,
    saveNow,
    blockedLeave,
    stayOnPage,
    leaveWithoutSaving,
  }
}

export type QuoteFormState = ReturnType<typeof useQuoteFormState>
