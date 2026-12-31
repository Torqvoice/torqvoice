'use client'

import { AppCard } from '@/components/app-card'
import { useState, useCallback, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { freezeUnfrozenInvoices } from '@/features/invoices/Actions/legacyInvoiceActions'
import { reapplyDesignToIssuedInvoices } from '@/features/invoices/Actions/invoiceDesignActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  FileText,
  Hash,
  ListPlus,
  Loader2,
  Lock,
  Palette,
  Receipt,
  Save,
} from 'lucide-react'
import { ReadOnlyBanner, SaveButton, ReadOnlyWrapper } from '../read-only-guard'
import { useSaveSettings } from '../use-save-settings'
import { useUnsavedSettings } from '../unsaved-settings'
import { getLastInvoiceNumber } from '@/features/settings/Actions/getLastInvoiceNumber'
import {
  type InvoiceNumbering,
  type NextNumberProblem,
  nextNumberProblem,
  writtenPrefix,
} from '@/features/settings/Lib/nextInvoiceNumber'
import { cn } from '@/lib/utils'
import { useConfirm } from '@/components/confirm-dialog'
import {
  type InvoiceLayoutConfig,
  getDefaultInvoiceLayout,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { CustomFieldsManager } from '@/features/custom-fields/Components/CustomFieldsManager'
import { useServiceType } from '@/components/service-type-context'

type TabType = 'general' | 'customFields'

interface FieldDef {
  id: string
  name: string
  label: string
  fieldType: string
  entityType: string
  options: string | null
  defaultValue: string | null
  required: boolean
  sortOrder: number
  isActive: boolean
}

interface InvoiceSettingsProps {
  settings: Record<string, string>
  /** Where the invoice numbers stand today. */
  numbering: InvoiceNumbering
  /** Fills the layout preview with this workshop's own letterhead. */
  workshop?: { name?: string; address?: string; phone?: string; email?: string; slogan?: string }
  /** Invoices that reached a customer before issuing existed, still unfrozen. */
  unfrozenInvoices?: number
  /** Invoices locked to the design they were issued with. */
  issuedInvoices?: number
  initialInvoiceLayout?: InvoiceLayoutConfig
  initialQuoteLayout?: InvoiceLayoutConfig
  customFields: FieldDef[]
  customFieldsEnabled: boolean
  /** Shown above the fields list on the Custom Fields tab: the guide and the ready-made fields. */
  customFieldsTop?: React.ReactNode
  /** Shown below it: the workshop's meters and equipment. */
  customFieldsBottom?: React.ReactNode
  telegramEnabled?: boolean
}

/** One labelled control with its one-line explanation beneath. */
function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string
  label: string
  hint?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** A switch with its name and explanation on the left, the way the tax page does it. */
function SwitchRow({
  id,
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  id: string
  label: string
  hint: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} className="mt-0.5" />
    </div>
  )
}

export function InvoiceSettings({
  settings,
  numbering,
  unfrozenInvoices = 0,
  issuedInvoices = 0,
  initialInvoiceLayout,
  initialQuoteLayout,
  customFields,
  customFieldsEnabled,
  customFieldsTop,
  customFieldsBottom,
}: InvoiceSettingsProps) {
  const router = useRouter()
  const serviceType = useServiceType()
  const searchParams = useSearchParams()
  const t = useTranslations('settings')
  const saveSettings = useSaveSettings()
  const [saving, setSaving] = useState(false)

  // Without custom fields on the plan there is no such tab, whatever the address says.
  const tab: TabType =
    customFieldsEnabled && searchParams.get('tab') === 'customFields' ? 'customFields' : 'general'
  const setTab = useCallback(
    (newTab: TabType) => {
      const params = new URLSearchParams(searchParams.toString())
      if (newTab === 'general') {
        params.delete('tab')
      } else {
        params.set('tab', newTab)
      }
      const qs = params.toString()
      router.replace(`/settings/invoice${qs ? `?${qs}` : ''}`, { scroll: false })
    },
    [router, searchParams]
  )

  const [invoicePrefix, setInvoicePrefix] = useState(
    settings[SETTING_KEYS.INVOICE_PREFIX] ?? '{year}-'
  )
  // One that was saved but can no longer be used is not shown: the numbering
  // passes it over, and the field said that invoice 1 was next when it was not.
  const [invoiceStartNumber, setInvoiceStartNumber] = useState(() => {
    const stored = settings[SETTING_KEYS.INVOICE_START_NUMBER] || ''
    return nextNumberProblem(stored, numbering.last) ? '' : stored
  })
  /** The last number as the server said it when a save was refused. */
  const [askedLast, setAskedLast] = useState<{ last: string | null } | null>(null)
  const lastNumber = askedLast ? askedLast.last : numbering.last
  const startNumberProblem = nextNumberProblem(invoiceStartNumber, lastNumber)
  const startNumberInput = useRef<HTMLInputElement>(null)
  const [quotePrefix, setQuotePrefix] = useState(settings[SETTING_KEYS.QUOTE_PREFIX] ?? 'QT-')
  const [quoteValidDays, setQuoteValidDays] = useState(
    settings[SETTING_KEYS.QUOTE_VALID_DAYS] ?? '30'
  )
  // What is stored, not a 14 nobody saved: work orders read an unset value as
  // no payment terms, so showing 14 here said terms were set when they were not.
  const [dueDays, setDueDays] = useState(settings[SETTING_KEYS.INVOICE_DUE_DAYS] ?? '')
  const [footerNote, setFooterNote] = useState(settings[SETTING_KEYS.INVOICE_FOOTER_NOTE] || '')
  const [invoiceLockEnabled, setInvoiceLockEnabled] = useState(
    settings[SETTING_KEYS.INVOICE_LOCK_ENABLED] === 'true'
  )
  const [invoiceLockTrigger, setInvoiceLockTrigger] = useState(
    settings[SETTING_KEYS.INVOICE_LOCK_TRIGGER] || 'paid'
  )
  const [quoteLockEnabled, setQuoteLockEnabled] = useState(
    settings[SETTING_KEYS.QUOTE_LOCK_ENABLED] === 'true'
  )
  const [quoteLockTrigger, setQuoteLockTrigger] = useState(
    settings[SETTING_KEYS.QUOTE_LOCK_TRIGGER] || 'accepted'
  )
  const [attachPdf, setAttachPdf] = useState(settings[SETTING_KEYS.EMAIL_ATTACH_PDF] !== 'false')
  const [shopFeeEnabled, setShopFeeEnabled] = useState(
    settings[SETTING_KEYS.SHOP_FEE_ENABLED] === 'true'
  )
  const [shopFeeLabel, setShopFeeLabel] = useState(
    settings[SETTING_KEYS.SHOP_FEE_LABEL] || t('invoice.shopFee.defaultLabel')
  )
  const [shopFeeMode, setShopFeeMode] = useState(
    settings[SETTING_KEYS.SHOP_FEE_MODE] === 'percent' ? 'percent' : 'flat'
  )
  const [shopFeeAmount, setShopFeeAmount] = useState(settings[SETTING_KEYS.SHOP_FEE_AMOUNT] || '')
  const [shopFeePercent, setShopFeePercent] = useState(
    settings[SETTING_KEYS.SHOP_FEE_PERCENT] || ''
  )
  const [shopFeeBase, setShopFeeBase] = useState(
    settings[SETTING_KEYS.SHOP_FEE_BASE] === 'laborParts' ? 'laborParts' : 'labor'
  )
  const [shopFeeCap, setShopFeeCap] = useState(settings[SETTING_KEYS.SHOP_FEE_CAP] || '')
  const [shopFeeAppliesTo, setShopFeeAppliesTo] = useState(() => {
    const v = settings[SETTING_KEYS.SHOP_FEE_APPLIES_TO]
    return v === 'workOrders' || v === 'quotes' ? v : 'both'
  })
  // The three paragraphs on what a lock freezes are worth reading once, not
  // every time somebody comes to change a due date. Folded away by default.
  const [lockDetailsOpen, setLockDetailsOpen] = useState(false)

  const markSaved = useUnsavedSettings(
    [
      invoicePrefix,
      invoiceStartNumber,
      quotePrefix,
      quoteValidDays,
      dueDays,
      footerNote,
      invoiceLockEnabled,
      invoiceLockTrigger,
      quoteLockEnabled,
      quoteLockTrigger,
      attachPdf,
      shopFeeEnabled,
      shopFeeLabel,
      shopFeeMode,
      shopFeeAmount,
      shopFeePercent,
      shopFeeBase,
      shopFeeCap,
      shopFeeAppliesTo,
    ],
    saving
  )

  const refuseStartNumber = (problem: NextNumberProblem, last: string | null) => {
    toast.error(
      problem === 'used'
        ? t('invoice.nextInvoiceNumberUsed', { last: last ?? '' })
        : t('invoice.nextInvoiceNumberNotWhole')
    )
    startNumberInput.current?.focus()
  }

  const handleSaveGeneral = async () => {
    if (startNumberProblem === 'notWhole') {
      refuseStartNumber(startNumberProblem, lastNumber)
      return
    }
    setSaving(true)
    if (invoiceStartNumber.trim() !== '') {
      // Without an answer the save below says what is wrong with the connection.
      const answer = await getLastInvoiceNumber({ format: invoicePrefix }).catch(() => null)
      if (answer?.success && answer.data) {
        const { last } = answer.data
        const problem = nextNumberProblem(invoiceStartNumber, last)
        if (problem) {
          setAskedLast({ last })
          setSaving(false)
          refuseStartNumber(problem, last)
          return
        }
      }
    }
    const saved = await saveSettings({
      [SETTING_KEYS.INVOICE_PREFIX]: invoicePrefix,
      [SETTING_KEYS.QUOTE_PREFIX]: quotePrefix,
      [SETTING_KEYS.QUOTE_VALID_DAYS]: quoteValidDays,
      [SETTING_KEYS.INVOICE_START_NUMBER]: invoiceStartNumber,
      [SETTING_KEYS.INVOICE_DUE_DAYS]: dueDays,
      [SETTING_KEYS.INVOICE_FOOTER_NOTE]: footerNote,
      [SETTING_KEYS.INVOICE_LOCK_ENABLED]: invoiceLockEnabled ? 'true' : 'false',
      [SETTING_KEYS.INVOICE_LOCK_TRIGGER]: invoiceLockTrigger,
      [SETTING_KEYS.QUOTE_LOCK_ENABLED]: quoteLockEnabled ? 'true' : 'false',
      [SETTING_KEYS.QUOTE_LOCK_TRIGGER]: quoteLockTrigger,
      [SETTING_KEYS.EMAIL_ATTACH_PDF]: attachPdf ? 'true' : 'false',
      [SETTING_KEYS.SHOP_FEE_ENABLED]: shopFeeEnabled ? 'true' : 'false',
      [SETTING_KEYS.SHOP_FEE_LABEL]: shopFeeLabel.trim(),
      [SETTING_KEYS.SHOP_FEE_MODE]: shopFeeMode,
      [SETTING_KEYS.SHOP_FEE_AMOUNT]: shopFeeAmount,
      [SETTING_KEYS.SHOP_FEE_PERCENT]: shopFeePercent,
      [SETTING_KEYS.SHOP_FEE_BASE]: shopFeeBase,
      [SETTING_KEYS.SHOP_FEE_CAP]: shopFeeCap,
      [SETTING_KEYS.SHOP_FEE_APPLIES_TO]: shopFeeAppliesTo,
    })
    setSaving(false)
    if (!saved) return
    markSaved()
    setAskedLast(null)
    router.refresh()
    toast.success(t('invoice.saved'))
  }

  const confirm = useConfirm()

  // Invoices sent before this version could lock what they print. Locked in
  // batches, one request each, so a workshop with thousands of them sees
  // progress rather than a timeout.
  const [unfrozen, setUnfrozen] = useState(unfrozenInvoices)
  const [freezing, setFreezing] = useState<{ done: number; total: number } | null>(null)
  const handleFreezeInvoices = async () => {
    const total = unfrozen
    const ok = await confirm({
      title: t('invoice.freezeConfirmTitle', { count: total }),
      description: t('invoice.freezeConfirmBody'),
      confirmLabel: t('invoice.freezeButton'),
    })
    if (!ok) return
    setFreezing({ done: 0, total })
    let done = 0
    try {
      let remaining = total
      while (remaining > 0) {
        const result = await freezeUnfrozenInvoices()
        if (!result.success || !result.data) throw new Error(result.success ? '' : result.error)
        done += result.data.frozen
        remaining = result.data.remaining
        setFreezing({ done, total })
        // A batch that locked nothing yet left some behind would loop forever.
        if (result.data.frozen === 0) break
      }
      setUnfrozen(remaining)
      toast.success(t('invoice.freezeDone', { count: done }))
      router.refresh()
    } catch {
      setUnfrozen(Math.max(0, total - done))
      toast.error(t('invoice.freezeFailed'))
    } finally {
      setFreezing(null)
    }
  }

  // Invoices already sent print from the design they were locked to. A
  // workshop that rebrands wants the new look on the archive too, so this
  // walks every issued invoice by cursor and moves only its design and logo.
  // A cursor rather than a count: a re-applied invoice is still issued, so
  // the set being walked never shrinks.
  const [reapplying, setReapplying] = useState<{ done: number; total: number } | null>(null)
  const handleReapplyDesign = async () => {
    const total = issuedInvoices
    const ok = await confirm({
      title: t('invoice.reapplyConfirmTitle', { count: total }),
      description: t('invoice.reapplyConfirmBody'),
      confirmLabel: t('invoice.reapplyButton'),
      destructive: true,
    })
    if (!ok) return
    setReapplying({ done: 0, total })
    let done = 0
    try {
      let cursor: string | undefined
      do {
        const result = await reapplyDesignToIssuedInvoices(cursor)
        if (!result.success || !result.data) throw new Error(result.success ? '' : result.error)
        done += result.data.updated
        cursor = result.data.nextCursor ?? undefined
        setReapplying({ done, total })
      } while (cursor)
      toast.success(t('invoice.reapplyDone', { count: done }))
      router.refresh()
    } catch {
      toast.error(t('invoice.reapplyFailed'))
    } finally {
      setReapplying(null)
    }
  }

  const nextNumber =
    writtenPrefix(invoicePrefix, numbering) +
    (invoiceStartNumber.trim() !== '' && !startNumberProblem
      ? invoiceStartNumber.trim()
      : numbering.next)
  const numberHint = (preview: string) =>
    t.rich('invoice.invoiceNumberFormatHint', {
      code: (chunks) => <code className="rounded bg-muted px-1">{chunks}</code>,
      bold: (chunks) => <span className="font-medium">{chunks}</span>,
      year: '{year}',
      preview,
    })

  return (
    <div className="space-y-6">
      <ReadOnlyBanner />
      <div>
        <h2 className="text-lg font-semibold">{t('invoice.title')}</h2>
        <p className="text-sm text-muted-foreground">
          {tab === 'customFields' ? t('customFields.description') : t('invoice.description')}
        </p>
      </div>

      {customFieldsEnabled && (
        <div className="flex gap-1 rounded-lg border bg-muted p-1">
          <button
            type="button"
            onClick={() => setTab('general')}
            className={cn(
              'flex-1 rounded-md px-4 py-2 text-sm font-medium transition-colors',
              tab === 'general'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('invoice.tabs.general')}
          </button>
          <button
            id="invoice-tab-custom-fields"
            type="button"
            onClick={() => setTab('customFields')}
            className={cn(
              'flex-1 rounded-md px-4 py-2 text-sm font-medium transition-colors',
              tab === 'customFields'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('invoice.tabs.customFields')}
          </button>
        </div>
      )}

      {tab === 'general' ? (
        <ReadOnlyWrapper>
          <div className="space-y-6">
            <AppCard
              id="invoice-numbering"
              icon={Hash}
              title={t('invoice.numberingTitle')}
              description={t('invoice.numberingDescription')}
            >
              <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
                <div className="space-y-4">
                  <h3 className="text-sm font-semibold">{t('invoice.sectionInvoices')}</h3>
                  <Field
                    id="invoicePrefix"
                    label={t('invoice.invoiceNumberFormat')}
                    hint={numberHint(nextNumber)}
                  >
                    <Input
                      id="invoicePrefix"
                      placeholder="{year}-"
                      value={invoicePrefix}
                      onChange={(e) => setInvoicePrefix(e.target.value)}
                    />
                  </Field>
                  <Field
                    id="invoiceStartNumber"
                    label={t('invoice.nextInvoiceNumber')}
                    hint={
                      startNumberProblem ? (
                        <span className="text-destructive">
                          {startNumberProblem === 'used'
                            ? t('invoice.nextInvoiceNumberUsed', { last: lastNumber ?? '' })
                            : t('invoice.nextInvoiceNumberNotWhole')}
                        </span>
                      ) : (
                        t.rich('invoice.nextInvoiceNumberHint', {
                          bold: (chunks) => (
                            <span className="font-medium text-foreground">{chunks}</span>
                          ),
                          number: nextNumber,
                        })
                      )
                    }
                  >
                    <Input
                      id="invoiceStartNumber"
                      ref={startNumberInput}
                      type="number"
                      min="1"
                      placeholder={numbering.next}
                      aria-invalid={startNumberProblem ? true : undefined}
                      value={invoiceStartNumber}
                      onChange={(e) => setInvoiceStartNumber(e.target.value)}
                      className="w-32"
                    />
                  </Field>
                  <Field id="dueDays" label={t('invoice.dueDays')} hint={t('invoice.dueDaysHint')}>
                    <Input
                      id="dueDays"
                      type="number"
                      min="0"
                      placeholder={t('invoice.dueDaysNone')}
                      value={dueDays}
                      onChange={(e) => setDueDays(e.target.value)}
                      className="w-40"
                    />
                  </Field>
                </div>

                <div className="space-y-4">
                  <h3 className="text-sm font-semibold">{t('invoice.sectionQuotes')}</h3>
                  <Field
                    id="quotePrefix"
                    label={t('invoice.quoteNumberFormat')}
                    hint={numberHint(`${writtenPrefix(quotePrefix, numbering)}1001`)}
                  >
                    <Input
                      id="quotePrefix"
                      placeholder="QT-"
                      value={quotePrefix}
                      onChange={(e) => setQuotePrefix(e.target.value)}
                    />
                  </Field>
                  <Field
                    id="quoteValidDays"
                    label={t('invoice.quoteValidDays')}
                    hint={t('invoice.quoteValidDaysHint')}
                  >
                    <Input
                      id="quoteValidDays"
                      type="number"
                      min="0"
                      placeholder="30"
                      value={quoteValidDays}
                      onChange={(e) => setQuoteValidDays(e.target.value)}
                      className="w-24"
                    />
                  </Field>
                </div>
              </div>
            </AppCard>

            <AppCard
              id="invoice-documents"
              icon={FileText}
              title={t('invoice.documentsTitle')}
              description={t('invoice.documentsDescription')}
              contentClassName="space-y-5"
            >
              <Field
                id="footerNote"
                label={t('invoice.customFooter')}
                hint={t('invoice.footerHint')}
              >
                <Textarea
                  id="footerNote"
                  placeholder={t('invoice.footerPlaceholder')}
                  rows={2}
                  value={footerNote}
                  onChange={(e) => setFooterNote(e.target.value)}
                />
              </Field>
              <SwitchRow
                id="attachPdf"
                label={t('invoice.attachPdfLabel')}
                hint={t('invoice.attachPdfHint')}
                checked={attachPdf}
                onCheckedChange={setAttachPdf}
              />
            </AppCard>

            <AppCard
              id="invoice-shop-fee"
              icon={Receipt}
              title={t('invoice.shopFee.title')}
              description={t('invoice.shopFee.description')}
              contentClassName="space-y-5"
            >
              <SwitchRow
                id="shopFeeEnabled"
                label={t('invoice.shopFee.enabled')}
                hint={t('invoice.shopFee.enabledHint')}
                checked={shopFeeEnabled}
                onCheckedChange={setShopFeeEnabled}
              />
              {shopFeeEnabled && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field id="shopFeeLabel" label={t('invoice.shopFee.label')}>
                    <Input
                      id="shopFeeLabel"
                      value={shopFeeLabel}
                      onChange={(e) => setShopFeeLabel(e.target.value)}
                    />
                  </Field>
                  <Field id="shopFeeAppliesTo" label={t('invoice.shopFee.appliesTo')}>
                    <Select value={shopFeeAppliesTo} onValueChange={setShopFeeAppliesTo}>
                      <SelectTrigger id="shopFeeAppliesTo">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="both">{t('invoice.shopFee.appliesToBoth')}</SelectItem>
                        <SelectItem value="workOrders">
                          {t('invoice.shopFee.appliesToWorkOrders')}
                        </SelectItem>
                        <SelectItem value="quotes">
                          {t('invoice.shopFee.appliesToQuotes')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field id="shopFeeMode" label={t('invoice.shopFee.mode')}>
                    <Select value={shopFeeMode} onValueChange={setShopFeeMode}>
                      <SelectTrigger id="shopFeeMode">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="flat">{t('invoice.shopFee.modeFlat')}</SelectItem>
                        <SelectItem value="percent">{t('invoice.shopFee.modePercent')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  {shopFeeMode === 'flat' ? (
                    <Field
                      id="shopFeeAmount"
                      label={t('invoice.shopFee.amount')}
                      hint={t('invoice.shopFee.amountHint')}
                    >
                      <Input
                        id="shopFeeAmount"
                        type="number"
                        min="0"
                        step="0.01"
                        value={shopFeeAmount}
                        onChange={(e) => setShopFeeAmount(e.target.value)}
                      />
                    </Field>
                  ) : (
                    <>
                      <Field id="shopFeePercent" label={t('invoice.shopFee.percent')}>
                        <Input
                          id="shopFeePercent"
                          type="number"
                          min="0"
                          step="0.1"
                          value={shopFeePercent}
                          onChange={(e) => setShopFeePercent(e.target.value)}
                        />
                      </Field>
                      <Field id="shopFeeBase" label={t('invoice.shopFee.base')}>
                        <Select value={shopFeeBase} onValueChange={setShopFeeBase}>
                          <SelectTrigger id="shopFeeBase">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="labor">{t('invoice.shopFee.baseLabor')}</SelectItem>
                            <SelectItem value="laborParts">
                              {t('invoice.shopFee.baseLaborParts')}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field
                        id="shopFeeCap"
                        label={t('invoice.shopFee.cap')}
                        hint={t('invoice.shopFee.capHint')}
                      >
                        <Input
                          id="shopFeeCap"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder={t('invoice.shopFee.capPlaceholder')}
                          value={shopFeeCap}
                          onChange={(e) => setShopFeeCap(e.target.value)}
                        />
                      </Field>
                    </>
                  )}
                </div>
              )}
            </AppCard>

            <AppCard
              id="invoice-lock"
              icon={Lock}
              title={t('invoice.lockTitle')}
              description={t('invoice.lockDescription')}
              contentClassName="space-y-5"
              footer={unfrozen === 0 ? t('invoice.freezeNone') : undefined}
            >
              <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
                <div className="space-y-2">
                  <Label
                    htmlFor="invoiceLockEnabled"
                    className="flex items-center justify-between gap-3"
                  >
                    <span>{t('invoice.lockInvoicesLabel')}</span>
                    <Switch
                      id="invoiceLockEnabled"
                      checked={invoiceLockEnabled}
                      onCheckedChange={setInvoiceLockEnabled}
                    />
                  </Label>
                  <Select
                    value={invoiceLockTrigger}
                    onValueChange={setInvoiceLockTrigger}
                    disabled={!invoiceLockEnabled}
                  >
                    <SelectTrigger id="invoiceLockTrigger" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sent">{t('invoice.lockTriggerSent')}</SelectItem>
                      <SelectItem value="paid">{t('invoice.lockTriggerPaid')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {invoiceLockTrigger === 'sent'
                      ? t('invoice.lockTriggerSentHint')
                      : t('invoice.lockTriggerPaidHint')}
                  </p>
                </div>

                <div className="space-y-2">
                  <Label
                    htmlFor="quoteLockEnabled"
                    className="flex items-center justify-between gap-3"
                  >
                    <span>{t('invoice.lockQuotesLabel')}</span>
                    <Switch
                      id="quoteLockEnabled"
                      checked={quoteLockEnabled}
                      onCheckedChange={setQuoteLockEnabled}
                    />
                  </Label>
                  <Select
                    value={quoteLockTrigger}
                    onValueChange={setQuoteLockTrigger}
                    disabled={!quoteLockEnabled}
                  >
                    <SelectTrigger id="quoteLockTrigger" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sent">{t('invoice.quoteLockTriggerSent')}</SelectItem>
                      <SelectItem value="accepted">
                        {t('invoice.quoteLockTriggerAccepted')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {quoteLockTrigger === 'sent'
                      ? t('invoice.quoteLockTriggerSentHint')
                      : t('invoice.quoteLockTriggerAcceptedHint')}
                  </p>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setLockDetailsOpen((open) => !open)}
                  aria-expanded={lockDetailsOpen}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  {lockDetailsOpen ? t('invoice.lockDetailsHide') : t('invoice.lockDetailsShow')}
                  {lockDetailsOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
                {lockDetailsOpen && (
                  <div className="mt-2 space-y-1.5 rounded-md border border-dashed p-3 text-xs leading-relaxed text-muted-foreground">
                    <p>{t('invoice.lockWhatItDoes')}</p>
                    <p>{t('invoice.lockWhatItAllows')}</p>
                    <p>{t('invoice.lockUnlockNote')}</p>
                  </div>
                )}
              </div>

              {unfrozen > 0 && (
                <div id="invoice-freeze-legacy" className="rounded-md border p-3">
                  <h4 className="text-sm font-medium">{t('invoice.freezeTitle')}</h4>
                  <div className="mt-1.5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t('invoice.freezeBody', { count: unfrozen })}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0"
                      disabled={freezing !== null}
                      onClick={handleFreezeInvoices}
                    >
                      {freezing && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                      {freezing
                        ? t('invoice.freezeProgress', {
                            done: freezing.done,
                            total: freezing.total,
                          })
                        : t('invoice.freezeButton')}
                    </Button>
                  </div>
                </div>
              )}
            </AppCard>

            {issuedInvoices > 0 && (
              <AppCard
                id="invoice-reapply-design"
                icon={Palette}
                title={t('invoice.reapplyTitle')}
                description={t('invoice.reapplyDescription')}
                contentClassName="space-y-3"
              >
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t('invoice.reapplyBody', { count: issuedInvoices })}
                </p>
                <div className="flex flex-col gap-3 rounded-md border border-dashed p-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="flex items-start gap-2 text-xs leading-relaxed text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {t('invoice.reapplyWarning')}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    disabled={reapplying !== null}
                    onClick={handleReapplyDesign}
                  >
                    {reapplying && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                    {reapplying
                      ? t('invoice.reapplyProgress', {
                          done: reapplying.done,
                          total: reapplying.total,
                        })
                      : t('invoice.reapplyButton')}
                  </Button>
                </div>
              </AppCard>
            )}

            <SaveButton>
              <div className="flex items-center gap-3">
                <Button data-save-shortcut onClick={handleSaveGeneral} disabled={saving}>
                  {saving ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  {t('invoice.saveInvoice')}
                </Button>
              </div>
            </SaveButton>
          </div>
        </ReadOnlyWrapper>
      ) : (
        <div className="space-y-8">
          {customFieldsTop}
          <section className="space-y-3" data-testid="own-custom-fields">
            <div className="space-y-1">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <ListPlus className="h-4 w-4 text-muted-foreground" />
                {t('customFields.ownFields.title')}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t(
                  serviceType === 'marine'
                    ? 'customFields.ownFields.descriptionMarine'
                    : 'customFields.ownFields.description'
                )}
              </p>
            </div>
            <CustomFieldsManager
              initialFields={customFields}
              layoutConfig={initialInvoiceLayout ?? getDefaultInvoiceLayout()}
              quoteLayoutConfig={initialQuoteLayout ?? getDefaultInvoiceLayout()}
            />
          </section>
          {customFieldsBottom}
        </div>
      )}
    </div>
  )
}
