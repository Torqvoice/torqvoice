'use client'

import React, { useState, useEffect, useCallback, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  Camera,
  CircleCheck,
  CreditCard,
  Download,
  FileText,
  Film,
  Loader2,
  Paperclip,
  FileCheck2,
} from 'lucide-react'
import { formatCurrency, formatDate as fmtDate, DEFAULT_DATE_FORMAT } from '@/lib/format'
import { balanceAfterPayments } from '@/lib/money'
import { taxableSubtotalOf } from '@/lib/taxable-lines'
import { calculateTotals, netLineTotal, discountAmountFor } from '@/lib/tax'
import { useLocale, useTranslations } from 'next-intl'
import {
  isCustomFieldId,
  fromCustomFieldId,
  getOrderedFieldIds,
  getVisibleFieldsForSection,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { SpecSheet } from '@/features/invoice-designer/Render/SpecSheet'
import { type PayVendor, VendorPayButton } from '@/features/payments/Components/VendorPayButton'
import { MediaLightbox } from '@/features/inspections/Components/MediaLightbox'
import { vehicleName as vehicleNameOf } from '@/lib/vehicle-name'

/** The vendors in the order their buttons stand, with the sentence each one is read out as. */
const PAY_VENDORS: {
  id: PayVendor
  label: 'payWithCard' | 'payWithVipps' | 'payWithPaypal' | 'payWithPaystack'
}[] = [
  { id: 'stripe', label: 'payWithCard' },
  { id: 'vipps', label: 'payWithVipps' },
  { id: 'paypal', label: 'payWithPaypal' },
  { id: 'paystack', label: 'payWithPaystack' },
]
import type { DocumentSpec } from '@/features/invoice-designer/Spec/documentSpec'
import type { PublicInvoiceRecord } from '@/lib/public-payload'
import { uniqueFiles } from '@/lib/unique-files'

interface InvoiceSettings {
  bankAccount: string
  orgNumber: string
  paymentTerms: string
  footerNote: string
  showBankAccount: boolean
  showOrgNumber: boolean
  dueDays: number
}

interface InvoiceLayoutConfig {
  sections: Array<{
    id: string
    visible: boolean
    order: number
    column?: 'left' | 'right'
    fields?: Array<{ id: string; visible: boolean }>
  }>
}

interface CustomField {
  label: string
  value: string
  fieldType: string
  fieldId?: string
}

function isFieldVisible(
  config: InvoiceLayoutConfig | undefined,
  sectionId: string,
  fieldId: string
): boolean {
  if (!config) return true
  const section = config.sections.find((s) => s.id === sectionId)
  if (!section?.visible) return false
  if (!section.fields) return true
  const field = section.fields.find((f) => f.id === fieldId)
  return field?.visible ?? true
}

function getSectionOrder(config: InvoiceLayoutConfig | undefined): string[] {
  if (!config)
    return [
      'header',
      'customer',
      'vehicle',
      'service',
      'parts_table',
      'labor_table',
      'findings',
      'totals',
      'general',
      'notes',
      'bank_account',
      'footer',
    ]
  return [...config.sections].sort((a, b) => a.order - b.order).map((s) => s.id)
}

function getCustomFieldsForSection(
  config: InvoiceLayoutConfig | null,
  sectionId: string,
  allCustomFields: CustomField[]
): CustomField[] {
  if (!config || !allCustomFields?.length) return []
  const section = config.sections.find((s) => s.id === sectionId)
  if (!section?.fields) return []
  const cfIds = new Set(
    section.fields
      .filter((f) => f.visible !== false && isCustomFieldId(f.id))
      .map((f) => fromCustomFieldId(f.id))
  )
  return allCustomFields.filter((cf) => cf.fieldId && cfIds.has(cf.fieldId))
}

function getUnassignedCustomFields(
  config: InvoiceLayoutConfig | null,
  allCustomFields: CustomField[]
): CustomField[] {
  if (!config || !allCustomFields?.length) return allCustomFields || []
  const assignedFieldIds = new Set<string>()
  for (const section of config.sections) {
    if (!section.fields) continue
    for (const f of section.fields) {
      if (isCustomFieldId(f.id)) {
        assignedFieldIds.add(fromCustomFieldId(f.id))
      }
    }
  }
  return allCustomFields.filter((cf) => !cf.fieldId || !assignedFieldIds.has(cf.fieldId))
}

function hasContent(html: string | null): boolean {
  if (!html) return false
  return html.replace(/<[^>]*>/g, '').trim().length > 0
}

export function InvoiceView({
  spec,
  record,
  workshop,
  currencyCode,
  currencyFormat = 'symbol',
  orgId,
  token,
  certificateUrl,
  enabledProviders = [],
  dueDate,
  invoiceSettings,
  logoUrl,
  showLogo = true,
  showCompanyName = true,
  showTorqvoiceBranding,
  expiryNote,
  dateFormat,
  timezone,
  termsOfSaleUrl,
  countView = true,
  primaryColor = '#d97706',
  headerStyle = 'standard',
  logoSize = 100,
  portalUrl,
  layoutConfig,
  serviceType = 'automotive',
  taxLabel,
}: {
  /** The document the workshop designed, built server-side from this job. */
  spec: DocumentSpec
  record: PublicInvoiceRecord
  workshop: { name: string; address: string; phone: string; email: string }
  currencyCode: string
  currencyFormat?: 'symbol' | 'code'
  orgId: string
  token: string
  /** Where the linked inspection's certificate downloads, when there is one to give. */
  certificateUrl?: string
  enabledProviders?: string[]
  /** The day it is due, worded as on the sheet. */
  dueDate?: string | null
  invoiceSettings?: InvoiceSettings
  logoUrl?: string
  showLogo?: boolean
  showCompanyName?: boolean
  showTorqvoiceBranding?: boolean
  /** The line saying when this link closes. Page chrome, never part of the sheet. */
  expiryNote?: React.ReactNode
  dateFormat?: string
  timezone?: string
  termsOfSaleUrl?: string
  /** False when somebody from the workshop is looking: only the customer's visits count. */
  countView?: boolean
  primaryColor?: string
  headerStyle?: string
  logoSize?: number
  portalUrl?: string
  layoutConfig?: InvoiceLayoutConfig
  serviceType?: 'automotive' | 'marine'
  taxLabel?: string
}) {
  const t = useTranslations('share.invoice')
  const tc = useTranslations('share.common')
  const locale = useLocale()
  const router = useRouter()
  // While the page is read again its figures are the old ones, so what is
  // left to pay is not offered from them.
  const [refreshing, startRefresh] = useTransition()
  const readAgain = useCallback(() => startRefresh(() => router.refresh()), [router])
  const [carouselIndex, setCarouselIndex] = useState<number | null>(null)
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentLoading, setPaymentLoading] = useState<string | null>(null)
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const [paymentSuccess, setPaymentSuccess] = useState<{ amount: number } | null>(null)
  const [verifying, setVerifying] = useState(false)
  /** A payment the customer came back from that the vendor does not report as paid. */
  const [unconfirmed, setUnconfirmed] = useState<{ provider: string; externalId: string } | null>(
    null
  )
  const [customAmount, setCustomAmount] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)

  // Track view on mount
  useEffect(() => {
    if (!countView) return
    fetch('/api/public/track-view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'invoice', token }),
    }).catch(() => {
      /* fire-and-forget */
    })
  }, [token, countView])

  const vehicleName = record.vehicle ? `${vehicleNameOf(record.vehicle)}` : ''
  const partsSubtotalStored = record.partItems.reduce((sum, p) => sum + p.total, 0)
  const laborSubtotalStored = record.laborItems.reduce((sum, l) => sum + l.total, 0)
  const computedSubtotalStored = partsSubtotalStored + laborSubtotalStored
  const computedDiscountStored = discountAmountFor(
    computedSubtotalStored,
    record.discountType,
    record.discountValue
  )
  const recordTaxInclusive = record.taxInclusive ?? false
  const { taxAmount: computedTax, totalAmount: computedTotal } = calculateTotals({
    subtotal: computedSubtotalStored,
    discountAmount: computedDiscountStored,
    taxRate: record.taxRate,
    taxInclusive: recordTaxInclusive,
    // The same lines the checkout totals, read the same way.
    taxableSubtotal: taxableSubtotalOf(record.partItems, record.laborItems),
  })

  // Universal display: net per-line/category in both modes (no-op for exclusive,
  // back-calculates for inclusive). The customer-facing total stays the same.
  const partsSubtotal = netLineTotal(partsSubtotalStored, record.taxRate, recordTaxInclusive)
  const laborSubtotal = netLineTotal(laborSubtotalStored, record.taxRate, recordTaxInclusive)
  const computedSubtotal = netLineTotal(computedSubtotalStored, record.taxRate, recordTaxInclusive)
  const computedDiscount = netLineTotal(computedDiscountStored, record.taxRate, recordTaxInclusive)
  const displayDiscountAmount = netLineTotal(
    record.discountAmount,
    record.taxRate,
    recordTaxInclusive
  )
  const displayTotal =
    record.totalAmount > 0 ? record.totalAmount : computedTotal > 0 ? computedTotal : record.cost
  const invoiceNum = record.invoiceNumber || `INV-${record.id.slice(-8).toUpperCase()}`
  const df = dateFormat || DEFAULT_DATE_FORMAT
  const tz = timezone || undefined
  const effectiveInvoiceDate = record.invoiceDate ?? record.startDateTime ?? record.serviceDate
  const serviceDate = fmtDate(effectiveInvoiceDate, df, tz)
  const paidFromPayments = record.payments.reduce((sum, p) => sum + p.amount, 0)
  const totalPaid = record.manuallyPaid ? displayTotal : paidFromPayments
  const balanceDue = balanceAfterPayments(displayTotal, totalPaid)
  const shopName = workshop.name || record.shopName || 'Torqvoice'

  // Layout config overrides for header field visibility & ordering
  const headerVisibleFields = getVisibleFieldsForSection(layoutConfig, 'header')
  const headerFieldOrder = getOrderedFieldIds(headerVisibleFields, [
    'logo',
    'company_name',
    'company_address',
    'company_phone',
    'company_email',
    'company_org_number',
  ])
  const effectiveShowLogo = headerVisibleFields ? headerFieldOrder.includes('logo') : showLogo
  const effectiveShowCompanyName = headerVisibleFields
    ? headerFieldOrder.includes('company_name')
    : showCompanyName

  const sectionOrder = getSectionOrder(layoutConfig)

  // Nothing is paid on a cancelled invoice.
  const showPaymentSection =
    !record.cancelled && enabledProviders.length > 0 && balanceDue > 0 && !verifying && !refreshing
  // On a phone the sheet is small print. What a customer looks for first is
  // said above it in plain type: what is owed and by when, or that it is paid.
  const showBalance = !record.cancelled && balanceDue > 0 && !verifying && !refreshing
  const showPaid = !record.cancelled && displayTotal > 0 && balanceDue <= 0 && !paymentSuccess

  // Deduplicated image list for carousel
  const attachments = uniqueFiles(record.attachments ?? [])
  const imageAttachments = attachments.filter((a) => a.fileType.startsWith('image/'))

  // The whole balance unless the customer typed an amount of their own, so it
  // follows the balance when the page is read again.
  const amountToPay = customAmount ? paymentAmount : balanceDue.toFixed(2)

  // Verify payment on return from provider
  const verifyPayment = useCallback(
    async (provider: string, externalId: string) => {
      setVerifying(true)
      setUnconfirmed(null)
      try {
        const res = await fetch(`/api/public/share/invoice/${orgId}/${token}/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider, externalId }),
        })
        const data = await res.json()
        if (data.verified) {
          setPaymentSuccess({ amount: data.amount })
          setCustomAmount(false)
          // The sheet and the balance were drawn before the payment was booked.
          readAgain()
        } else {
          setUnconfirmed({ provider, externalId })
        }
      } catch {
        setUnconfirmed({ provider, externalId })
      } finally {
        setVerifying(false)
      }
    },
    [orgId, token, readAgain]
  )

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const sessionId = params.get('session_id')
    const reference = params.get('reference')

    // PayPal sends the order id back as "token" beside the marker we set.
    const paypalOrderId = params.get('paypal') === 'return' ? params.get('token') : null

    // Paystack comes back with a reference too, so its marker is read first.
    const paystackReference = params.get('paystack') === 'return' ? reference : null

    if (sessionId) {
      verifyPayment('stripe', sessionId)
      window.history.replaceState({}, '', window.location.pathname)
    } else if (paystackReference) {
      verifyPayment('paystack', paystackReference)
      window.history.replaceState({}, '', window.location.pathname)
    } else if (reference) {
      verifyPayment('vipps', reference)
      window.history.replaceState({}, '', window.location.pathname)
    } else if (paypalOrderId) {
      verifyPayment('paypal', paypalOrderId)
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [verifyPayment])

  const handleDownloadPDF = async () => {
    setDownloading(true)
    setDownloadFailed(false)
    try {
      const res = await fetch(`/api/public/share/invoice/${orgId}/${token}/pdf`)
      // Closed since the page was opened: read again, it says so.
      if (res.status === 404 || res.status === 410) {
        readAgain()
        return
      }
      if (!res.ok) throw new Error('Failed')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${invoiceNum}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setDownloadFailed(true)
    } finally {
      setDownloading(false)
    }
  }

  const handlePayment = async (provider: string) => {
    setPaymentError(null)
    const amount = Number.parseFloat(amountToPay)
    if (Number.isNaN(amount) || amount < 0.01) {
      setPaymentError(t('errorInvalidAmount'))
      return
    }
    if (amount > balanceDue + 0.01) {
      setPaymentError(
        t('errorExceedsBalance', {
          amount: formatCurrency(balanceDue, currencyCode, currencyFormat),
        })
      )
      return
    }

    setPaymentLoading(provider)
    try {
      const res = await fetch(`/api/public/share/invoice/${orgId}/${token}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, amount }),
      })
      const data = await res.json()
      if (!res.ok) {
        // The invoice moved on after this page was opened: paid, cancelled,
        // closed, or a line added. Read again, the page shows it as it is now.
        const changed = res.status === 404 || res.status === 410 || data.code === 'changed'
        if (changed) {
          setCustomAmount(false)
          readAgain()
        }
        // A vendor failure is the workshop's to read, on the integration's
        // activity log; the customer gets one line they can act on.
        setPaymentError(t(changed ? 'errorInvoiceChanged' : 'errorCheckoutFailed'))
        return
      }
      window.location.href = data.redirectUrl
    } catch {
      setPaymentError(t('errorCheckoutFailed'))
    } finally {
      setPaymentLoading(null)
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="text-2xl font-bold">{t('title')}</h1>
        <div className="flex flex-wrap gap-2">
          {/* The certificate of the inspection this document came with. */}
          {certificateUrl && (
            <a
              href={certificateUrl}
              className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium"
              style={{ borderColor: primaryColor, color: primaryColor }}
            >
              <FileCheck2 className="h-4 w-4" />
              {tc('downloadCertificate')}
            </a>
          )}
          <button
            onClick={handleDownloadPDF}
            disabled={downloading}
            className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            style={{ backgroundColor: primaryColor }}
          >
            {downloading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {t('downloadPdf')}
          </button>
        </div>
      </div>

      {downloadFailed && (
        <p role="alert" className="mb-6 text-sm text-red-600 print:hidden">
          {t('pdfFailed')}
        </p>
      )}

      {/* The workshop cancelled this invoice: it stays readable, marked. */}
      {record.cancelled && (
        <div
          role="status"
          data-testid="invoice-cancelled"
          className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
        >
          <p className="font-semibold">{t('cancelledTitle')}</p>
          <p className="mt-0.5">{t('cancelledBody')}</p>
        </div>
      )}

      {/* Payment Success Banner */}
      {paymentSuccess && (
        <div
          role="status"
          className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center shadow-sm dark:border-emerald-800 dark:bg-emerald-900/20"
        >
          <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/40">
            <svg
              className="h-5 w-5 text-emerald-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2.5}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <p className="text-lg font-semibold text-emerald-700 dark:text-emerald-400">
            {t('paymentReceived')}
          </p>
          <p className="text-sm text-emerald-600 dark:text-emerald-500">
            {t('paymentApplied', {
              amount: formatCurrency(paymentSuccess.amount, currencyCode, currencyFormat),
            })}
          </p>
        </div>
      )}

      {/* Verifying Banner */}
      {verifying && (
        <div className="mb-6 flex items-center justify-center gap-2 rounded-xl border bg-gray-50 p-5 shadow-sm dark:bg-gray-800">
          <Loader2 className="h-5 w-5 animate-spin text-amber-600" />
          <span className="font-medium">{t('verifyingPayment')}</span>
        </div>
      )}

      {/* Back from the vendor with no payment to show: paid and slow to be
          reported, or never finished. Said apart from the pay buttons, so
          nobody takes them for the next step and pays twice. */}
      {unconfirmed && !verifying && balanceDue > 0 && (
        <div
          role="alert"
          className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <p className="font-semibold">{t('unconfirmedTitle')}</p>
          <p className="mt-0.5">{t('unconfirmedBody')}</p>
          <button
            type="button"
            onClick={() => verifyPayment(unconfirmed.provider, unconfirmed.externalId)}
            className="mt-3 inline-flex min-h-11 items-center rounded-lg border border-amber-400 bg-white px-4 font-medium dark:bg-transparent"
          >
            {t('checkAgain')}
          </button>
        </div>
      )}

      {/* The invoice moved on while the page stood open. */}
      {paymentError && !showPaymentSection && !refreshing && (
        <p role="alert" className="mb-3 text-sm text-red-600">
          {paymentError}
        </p>
      )}

      {showPaid && (
        <div
          role="status"
          data-testid="invoice-paid"
          className="mb-6 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300"
        >
          <CircleCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="text-sm font-semibold">{t('paidTitle')}</p>
        </div>
      )}

      {/* What is owed, and paying it when the workshop takes payment online. */}
      {showBalance && (
        <div
          data-testid="invoice-balance"
          className="mb-6 overflow-hidden rounded-xl border shadow-sm print:hidden"
        >
          <div className="bg-linear-to-r from-amber-500 to-amber-600 px-5 py-3 text-white">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="text-sm font-semibold">{t('balanceDue')}</span>
              </div>
              <span className="text-lg font-bold">
                {formatCurrency(balanceDue, currencyCode, currencyFormat)}
              </span>
            </div>
            {dueDate && (
              <p className="mt-0.5 flex justify-between gap-3 text-sm">
                <span>{t('dueDate')}</span>
                <span className="font-semibold">{dueDate}</span>
              </p>
            )}
          </div>
          {showPaymentSection && (
            <div className="bg-white p-5 dark:bg-gray-900">
              {/* Amount selection */}
              <div className="mb-4">
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-pressed={!customAmount}
                    onClick={() => setCustomAmount(false)}
                    className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                      !customAmount
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-400'
                    }`}
                  >
                    {t('fullAmount')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={customAmount}
                    onClick={() => {
                      if (!customAmount) setPaymentAmount(balanceDue.toFixed(2))
                      setCustomAmount(true)
                    }}
                    className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                      customAmount
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-400'
                    }`}
                  >
                    {t('partialPayment')}
                  </button>
                </div>
                {customAmount && (
                  <div className="mt-3">
                    <label
                      htmlFor="payAmount"
                      className="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400"
                    >
                      {t('enterAmount')}
                    </label>
                    <input
                      id="payAmount"
                      type="number"
                      step="0.01"
                      min="0.01"
                      max={balanceDue}
                      value={paymentAmount}
                      onChange={(e) => setPaymentAmount(e.target.value)}
                      className="w-full max-w-50 rounded-lg border bg-white px-3 py-2 text-lg font-semibold tabular-nums focus:border-amber-500 focus:ring-1 focus:ring-amber-500 focus:outline-none dark:bg-gray-800"
                    />
                  </div>
                )}
              </div>

              {paymentError && (
                <p role="alert" className="mb-3 text-sm text-red-600">
                  {paymentError}
                </p>
              )}

              {/* Provider buttons, each drawn like the vendor's own checkout
                button. Its name is what it shows, "Pay with PayPal 1,000.00". */}
              <div className="flex flex-wrap gap-x-3 gap-y-4">
                {PAY_VENDORS.filter((vendor) => enabledProviders.includes(vendor.id)).map(
                  (vendor) => {
                    const amount = formatCurrency(
                      Number.parseFloat(amountToPay) || 0,
                      currencyCode,
                      currencyFormat
                    )
                    return (
                      <VendorPayButton
                        key={vendor.id}
                        vendor={vendor.id}
                        caption={(mark) => t.rich('payWithVendor', { vendor: () => mark })}
                        amount={amount}
                        label={t(vendor.label, { amount })}
                        loading={paymentLoading === vendor.id}
                        disabled={paymentLoading !== null}
                        onClick={() => handlePayment(vendor.id)}
                      />
                    )
                  }
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* The saved design, drawn by the same engine as the designer and the
          printed PDF. The sheet is its own paper, so it stands on the page
          rather than being boxed inside another card. */}
      <SpecSheet spec={spec} />

      <div className="mt-6 space-y-6 empty:hidden">
        {/* Service Images (not part of layout config sections) */}
        {imageAttachments.length > 0 && (
          <div className="rounded-xl border bg-white p-5 shadow-sm dark:bg-gray-900">
            <h4 className="mb-3 flex items-center gap-2 font-semibold">
              <Camera className="h-4 w-4" />
              {t('serviceImages', { count: imageAttachments.length })}
            </h4>
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {imageAttachments.map((att, idx) => (
                <button
                  key={att.id}
                  type="button"
                  onClick={() => setCarouselIndex(idx)}
                  className="group flex flex-col overflow-hidden rounded-lg border"
                >
                  <img
                    src={att.fileUrl}
                    alt={att.description || att.fileName}
                    className="aspect-square w-full object-cover transition-transform group-hover:scale-105"
                  />
                  <p className="truncate px-1.5 py-1 text-xs text-gray-500">
                    {att.description || '\u00A0'}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Service Videos */}
        {(() => {
          const videoAttachments = (record.attachments || []).filter((a) =>
            a.fileType.startsWith('video/')
          )
          if (videoAttachments.length === 0) return null
          return (
            <div className="rounded-xl border bg-white p-5 shadow-sm dark:bg-gray-900">
              <h4 className="mb-3 flex items-center gap-2 font-semibold">
                <Film className="h-4 w-4" />
                {t('serviceVideos', { count: videoAttachments.length })}
              </h4>
              <div className="space-y-3">
                {videoAttachments.map((att) => (
                  <div key={att.id} className="overflow-hidden rounded-lg border">
                    <video
                      src={att.fileUrl}
                      controls
                      preload="metadata"
                      playsInline
                      className="w-full"
                    />
                    {att.description && (
                      <p className="whitespace-pre-line px-3 py-2 text-sm text-gray-500">
                        {att.description}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )
        })()}

        {/* Diagnostic Reports */}
        {record.attachments &&
          (() => {
            // Photos and videos have their own cards above.
            const reports = attachments.filter(
              (a) => !a.fileType.startsWith('image/') && !a.fileType.startsWith('video/')
            )
            if (reports.length === 0) return null
            return (
              <div className="rounded-xl border bg-white p-5 shadow-sm dark:bg-gray-900">
                <h4 className="mb-3 flex items-center gap-2 font-semibold">
                  <Paperclip className="h-4 w-4" />
                  {t('diagnosticReports', { count: reports.length })}
                </h4>
                <div className="space-y-2">
                  {reports.map((att) => (
                    <a
                      key={att.id}
                      href={att.fileUrl}
                      download={att.fileName}
                      className="flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-gray-50 dark:hover:bg-gray-800"
                    >
                      {att.fileType === 'application/pdf' ? (
                        <FileText className="h-5 w-5 shrink-0 text-red-500" />
                      ) : (
                        <Paperclip className="h-5 w-5 shrink-0 text-gray-400" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{att.fileName}</p>
                      </div>
                      <Download className="h-4 w-4 shrink-0 text-gray-400" />
                    </a>
                  ))}
                </div>
              </div>
            )
          })()}
      </div>

      {portalUrl && (
        <div className="mt-3 border-t pt-3 text-center">
          <p className="text-xs text-muted-foreground">
            {tc('portalMessage')}{' '}
            <a href={portalUrl} className="font-medium text-primary hover:underline">
              {tc('customerPortal')}
            </a>
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-col items-center gap-1 print:hidden">
        {showTorqvoiceBranding ? (
          <div className="flex items-center justify-center gap-1.5">
            <span className="text-xs text-gray-400">{tc('poweredBy')}</span>
            <img src="/torqvoice_app_logo.png" alt="Torqvoice" className="h-4 w-4" />
            <a
              href="https://torqvoice.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300"
            >
              Torqvoice
            </a>
          </div>
        ) : (
          <p className="text-center text-xs text-gray-400">{shopName}</p>
        )}
        {termsOfSaleUrl && (
          <a
            href={termsOfSaleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-gray-400 hover:text-gray-600"
          >
            {tc('termsOfSale')}
          </a>
        )}
      </div>
      {expiryNote}

      <MediaLightbox
        images={imageAttachments.map((a) => ({
          url: a.fileUrl,
          caption: a.description || a.fileName,
        }))}
        index={carouselIndex}
        onClose={() => setCarouselIndex(null)}
        onNavigate={setCarouselIndex}
      />
    </div>
  )
}
