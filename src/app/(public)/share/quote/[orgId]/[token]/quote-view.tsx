'use client'

import {
  ArrowDown,
  Ban,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ClockAlert,
  Download,
  FileText,
  Loader2,
  Mail,
  MessageSquare,
  Phone,
  Wrench,
  X,
  FileCheck2,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { type CustomerQuoteState, customerQuoteState } from '@/features/portal/Lib/quoteVisibility'
import type { QuoteAnswer } from '@/features/quotes/Lib/recordQuoteResponse'
import { formatDate as fmtDate, DEFAULT_DATE_FORMAT } from '@/lib/format'
import {
  isCustomFieldId,
  fromCustomFieldId,
  getOrderedFieldIds,
  getVisibleFieldsForSection,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { SpecSheet } from '@/features/invoice-designer/Render/SpecSheet'
import type { DocumentSpec } from '@/features/invoice-designer/Spec/documentSpec'
import type { PublicAttachment, PublicQuoteRecord } from '@/lib/public-payload'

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

function isSectionVisible(config: InvoiceLayoutConfig | undefined, sectionId: string): boolean {
  if (!config) return true
  const section = config.sections.find((s) => s.id === sectionId)
  return section?.visible ?? true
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

export function QuoteView({
  spec,
  quote,
  workshop,
  currencyCode,
  currencyFormat = 'symbol',
  orgId,
  token,
  certificateUrl,
  logoUrl,
  showTorqvoiceBranding,
  stillValid = true,
  version,
  totalText,
  validUntilText,
  expiryNote,
  dateFormat,
  timezone,
  primaryColor = '#d97706',
  headerStyle = 'standard',
  logoSize = 100,
  portalUrl,
  imageAttachments = [],
  documentAttachments = [],
  layoutConfig,
  serviceType = 'automotive',
  taxLabel,
}: {
  /** The document the workshop designed, built server-side from this quote. */
  spec: DocumentSpec
  quote: PublicQuoteRecord
  workshop: { name: string; address: string; phone: string; email: string }
  currencyCode: string
  currencyFormat?: 'symbol' | 'code'
  orgId: string
  token: string
  /** Where the linked inspection's certificate downloads, when there is one to give. */
  certificateUrl?: string
  logoUrl?: string
  showTorqvoiceBranding?: boolean
  /** False once the quote's last valid day has passed at the workshop: it can be read, not answered. */
  stillValid?: boolean
  /** The quote as this page shows it. The answer brings it back, so a quote changed since is not accepted unseen. */
  version?: string
  /** What the quote comes to and its last valid day, written by the server as the workshop writes them. */
  totalText?: string
  validUntilText?: string
  /** The line saying when this link closes. Page chrome, never part of the sheet. */
  expiryNote?: React.ReactNode
  dateFormat?: string
  timezone?: string
  primaryColor?: string
  headerStyle?: string
  logoSize?: number
  portalUrl?: string
  imageAttachments?: PublicAttachment[]
  documentAttachments?: PublicAttachment[]
  layoutConfig?: InvoiceLayoutConfig
  serviceType?: 'automotive' | 'marine'
  taxLabel?: string
}) {
  const t = useTranslations('share.quote')
  const tc = useTranslations('share.common')

  const [downloading, setDownloading] = useState(false)
  const [pdfFailed, setPdfFailed] = useState(false)
  const router = useRouter()
  const tAnswer = useTranslations('portal.quoteDetail')
  const [answered, setAnswered] = useState<QuoteAnswer | null>(null)
  const [submitting, setSubmitting] = useState(false)
  // Accepting tells the workshop to go ahead, and saying no that it is off, so
  // the first press only asks.
  const [mode, setMode] = useState<'idle' | 'confirming' | 'asking' | 'declining'>('idle')
  const [problem, setProblem] = useState<'failed' | 'changed' | null>(null)
  const state = customerQuoteState(answered ?? quote.status, stillValid)
  // Where a quote stands is the first thing on a page opened to see it. An
  // answer given just now is confirmed where it was given, under the quote.
  const [settledOnOpening] = useState(state !== 'waiting')
  const [changeMessage, setChangeMessage] = useState('')
  const [declineReason, setDeclineReason] = useState('')
  const [carouselIndex, setCarouselIndex] = useState<number | null>(null)

  // Track view on mount
  useEffect(() => {
    fetch('/api/public/track-view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'quote', token }),
    }).catch(() => {
      /* fire-and-forget */
    })
  }, [token])

  const quoteNum = quote.quoteNumber || `QT-${quote.id.slice(-8).toUpperCase()}`
  const df = dateFormat || DEFAULT_DATE_FORMAT
  const tz = timezone || undefined
  const createdDate = fmtDate(quote.createdAt, df, tz)
  const validUntilDate = quote.validUntil ? fmtDate(quote.validUntil, df, tz) : null
  const shopName = workshop.name || 'Torqvoice'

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
  const effectiveShowLogo = headerVisibleFields ? headerFieldOrder.includes('logo') : true
  const effectiveShowCompanyName = headerVisibleFields
    ? headerFieldOrder.includes('company_name')
    : true

  const sectionOrder = getSectionOrder(layoutConfig)

  // Image carousel
  const openCarousel = (index: number) => setCarouselIndex(index)
  const closeCarousel = () => setCarouselIndex(null)
  const prevImage = useCallback(
    () => setCarouselIndex((i) => (i !== null && i > 0 ? i - 1 : i)),
    []
  )
  const nextImage = useCallback(
    () => setCarouselIndex((i) => (i !== null && i < imageAttachments.length - 1 ? i + 1 : i)),
    [imageAttachments.length]
  )

  useEffect(() => {
    if (carouselIndex === null) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCarousel()
      else if (e.key === 'ArrowLeft') prevImage()
      else if (e.key === 'ArrowRight') nextImage()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [carouselIndex, prevImage, nextImage])

  const touchStartX = useRef<number | null>(null)
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX
  }
  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return
    const diff = e.changedTouches[0].clientX - touchStartX.current
    if (Math.abs(diff) > 50) {
      if (diff > 0) prevImage()
      else nextImage()
    }
    touchStartX.current = null
  }

  const handleDownloadPDF = async () => {
    setDownloading(true)
    setPdfFailed(false)
    try {
      const res = await fetch(`/api/public/share/quote/${orgId}/${token}/pdf`)
      if (!res.ok) throw new Error('Failed')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${quoteNum}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setPdfFailed(true)
    }
    setDownloading(false)
  }

  const handleQuoteResponse = async (action: QuoteAnswer, message?: string) => {
    setSubmitting(true)
    setProblem(null)
    try {
      const res = await fetch('/api/public/forms/quote-response', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quoteId: quote.id, publicToken: token, action, message, version }),
      })
      const data = await res.json()
      if (data.success) {
        setAnswered(action)
        setMode('idle')
        setChangeMessage('')
        setDeclineReason('')
      } else {
        // Changed, answered in another tab, made into a job or withdrawn
        // since this page was opened: read it again, so the page shows where
        // the quote stands now. The server's reason is English; the customer
        // reads their own language.
        setProblem(data.changed ? 'changed' : 'failed')
        if (action === 'accepted') setMode('idle')
        router.refresh()
      }
    } catch {
      setProblem('failed')
    }
    setSubmitting(false)
  }

  const problemNote = problem && (
    <p
      role="alert"
      className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-800"
    >
      {problem === 'changed' ? t('changedMeanwhile') : tAnswer('answerFailed')}
    </p>
  )

  const confirmAccept = (
    <div>
      <p className="font-medium">{tAnswer('confirmAcceptTitle')}</p>
      <p className="mt-1 text-sm text-gray-600">{tAnswer('confirmAcceptBody')}</p>
      {totalText && (
        <p className="mt-2 text-sm">
          {t('total')}: <bdi className="text-lg font-bold">{totalText}</bdi>
        </p>
      )}
      <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={() => setMode('idle')}
          disabled={submitting}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-300 bg-white px-5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          {t('cancel')}
        </button>
        <button
          type="button"
          onClick={() => handleQuoteResponse('accepted')}
          disabled={submitting}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50"
          style={{ backgroundColor: primaryColor }}
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          {tAnswer('confirmAcceptYes')}
        </button>
      </div>
    </div>
  )

  const settled: Record<
    Exclude<CustomerQuoteState, 'waiting'>,
    { icon: typeof Check; look: string; title: string; body: string }
  > = {
    accepted: {
      icon: Check,
      look: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      title: t('quoteAccepted'),
      body: t('quoteAcceptedMessage'),
    },
    changes_requested: {
      icon: MessageSquare,
      look: 'border-orange-200 bg-orange-50 text-orange-800',
      title: t('changesRequested'),
      body: t('changesRequestedMessage'),
    },
    rejected: {
      icon: Ban,
      look: 'border-gray-300 bg-gray-50 text-gray-800',
      title: answered ? tAnswer('declinedTitle') : t('rejectedTitle'),
      body: answered ? tAnswer('declinedBody') : t('rejectedBody'),
    },
    expired: {
      icon: ClockAlert,
      look: 'border-amber-300 bg-amber-50 text-amber-900',
      title: t('expiredTitle'),
      // A quote the workshop closed early has a last day still to come.
      body:
        validUntilText && !stillValid
          ? t('expiredBody', { date: validUntilText })
          : t('expiredBodyNoDate'),
    },
    converted: {
      icon: Wrench,
      look: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      title: t('convertedTitle'),
      body: t('convertedBody'),
    },
  }

  // The same for no. The reason is the customer's to give or leave out.
  const declineForm = (
    <div>
      <p className="font-medium">{tAnswer('confirmDeclineTitle')}</p>
      <p className="mt-1 text-sm text-gray-600">{tAnswer('confirmDeclineBody')}</p>
      <label
        htmlFor="quote-decline-reason"
        className="mt-3 mb-2 block text-sm font-medium text-gray-700"
      >
        {tAnswer('declineReason')}
      </label>
      <textarea
        id="quote-decline-reason"
        value={declineReason}
        onChange={(e) => setDeclineReason(e.target.value)}
        rows={2}
        maxLength={2000}
        // 16px on a phone: Safari zooms the page into a smaller field.
        className="w-full rounded-lg border border-gray-300 p-3 text-base focus:border-blue-500 focus:ring-1 focus:ring-blue-500 sm:text-sm"
        placeholder={tAnswer('declinePlaceholder')}
      />
      <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={() => {
            setMode('idle')
            setDeclineReason('')
            setProblem(null)
          }}
          disabled={submitting}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-300 bg-white px-5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          {t('cancel')}
        </button>
        <button
          type="button"
          onClick={() => handleQuoteResponse('rejected', declineReason)}
          disabled={submitting}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-gray-800 px-5 py-2.5 text-sm font-medium text-white hover:bg-gray-900 disabled:opacity-50"
        >
          {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {tAnswer('confirmDeclineYes')}
        </button>
      </div>
    </div>
  )

  /** Where a quote that no longer waits stands, and who to ask about it. */
  const settledNotice = () => {
    if (state === 'waiting') return null
    const { icon: Icon, look, title, body } = settled[state]
    return (
      <div role="status" className={`rounded-lg border p-4 ${look}`}>
        <div className="flex items-center gap-2">
          <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="font-medium">{title}</p>
        </div>
        <p className="mt-1 text-sm">{body}</p>
        {state === 'changes_requested' && stillValid && !answered && (
          <div className="mt-4 space-y-3 rounded-lg border bg-white p-4 text-gray-900">
            {problemNote}
            {mode === 'confirming' ? (
              confirmAccept
            ) : mode === 'declining' ? (
              declineForm
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm">{t('acceptAnyway')}</p>
                <div className="flex flex-col gap-3 sm:flex-row-reverse">
                  {acceptButton}
                  {declineButton}
                </div>
              </div>
            )}
          </div>
        )}
        {workshop.name && (workshop.phone || workshop.email) && (
          <div className="mt-3 border-t border-current/20 pt-2 text-sm">
            <p>{t('contact', { workshop: workshop.name })}</p>
            <div className="flex flex-wrap gap-x-5">
              {workshop.phone && (
                <a
                  href={`tel:${workshop.phone.replace(/\s+/g, '')}`}
                  className="inline-flex min-h-11 items-center gap-2 font-medium underline underline-offset-2"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  <span dir="ltr">{workshop.phone}</span>
                </a>
              )}
              {workshop.email && (
                <a
                  href={`mailto:${workshop.email}`}
                  className="inline-flex min-h-11 items-center gap-2 font-medium break-all underline underline-offset-2"
                >
                  <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {workshop.email}
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  const acceptButton = (
    <button
      type="button"
      onClick={() => {
        setProblem(null)
        setMode('confirming')
      }}
      className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium text-white"
      style={{ backgroundColor: primaryColor }}
    >
      <Check className="h-4 w-4" />
      {t('acceptQuote')}
    </button>
  )

  const declineButton = (
    <button
      type="button"
      onClick={() => {
        setProblem(null)
        setMode('declining')
      }}
      className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
    >
      <X className="h-4 w-4" />
      {tAnswer('decline')}
    </button>
  )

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

      {pdfFailed && (
        <p role="alert" className="mb-4 text-sm font-medium text-red-700">
          {t('pdfFailed')}
        </p>
      )}

      {settledOnOpening && state !== 'waiting' && <div className="mb-6">{settledNotice()}</div>}

      {/* What the quote comes to and that it waits for an answer, before the
          sheet: on a phone the sheet is a printed page made small, and the
          buttons are a long way below it. */}
      {state === 'waiting' && (
        <div className="mb-6 rounded-lg border bg-white p-4 shadow-sm print:hidden">
          <p className="font-medium">{tAnswer('answerTitle')}</p>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            {totalText && (
              <p className="text-sm">
                {t('total')}: <bdi className="text-lg font-bold">{totalText}</bdi>
              </p>
            )}
            {validUntilText && (
              <p className="text-sm text-gray-600">{t('validUntil', { date: validUntilText })}</p>
            )}
          </div>
          <a
            href="#quote-answer"
            className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline underline-offset-2"
          >
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
            {t('answerBelow')}
          </a>
        </div>
      )}

      {/* The saved design, drawn by the same engine as the designer and the
          printed PDF. The sheet is its own paper, so it stands on the page
          rather than being boxed inside another card. */}
      <SpecSheet spec={spec} />

      <div className="mt-6 rounded-xl border bg-white p-6 shadow-sm empty:hidden sm:p-8 dark:bg-gray-900 [&>div:first-child]:mt-0">
        {/* Image Attachments (not part of layout config sections) */}
        {imageAttachments.length > 0 && (
          <div className="mt-6">
            <h4 className="mb-3 flex items-center gap-2 font-semibold">
              <Camera className="h-4 w-4" />
              {t('images', { count: imageAttachments.length })}
            </h4>
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {imageAttachments.map((att, idx) => (
                <button
                  key={att.id}
                  type="button"
                  onClick={() => openCarousel(idx)}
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

        {/* Document Attachments */}
        {documentAttachments.length > 0 && (
          <div className="mt-6">
            <h4 className="mb-3 font-semibold">{t('documents')}</h4>
            <div className="space-y-2">
              {documentAttachments.map((att) => (
                <a
                  key={att.id}
                  href={att.fileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 rounded-md border p-3 transition-colors hover:bg-gray-50 dark:hover:bg-gray-800"
                >
                  <FileText className="h-4 w-4 shrink-0 text-red-500" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {att.fileName}
                  </span>
                  <Download className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                </a>
              ))}
            </div>
          </div>
        )}

        {/* Customer Actions */}
        {state === 'waiting' && (
          <div id="quote-answer" className="mt-8 scroll-mt-4 space-y-4">
            {problemNote}
            {mode === 'confirming' && confirmAccept}
            {mode === 'declining' && declineForm}
            {mode === 'idle' && (
              // The yes first on a phone, and at the end of the row where there
              // is room for one.
              <div className="flex flex-col gap-3 sm:flex-row-reverse">
                {acceptButton}
                <button
                  type="button"
                  onClick={() => {
                    setProblem(null)
                    setMode('asking')
                  }}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-gray-300 px-5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  <MessageSquare className="h-4 w-4" />
                  {t('requestChanges')}
                </button>
                {declineButton}
              </div>
            )}
            {mode === 'asking' && (
              <div className="rounded-lg border border-gray-200 p-4">
                <label
                  htmlFor="quote-changes"
                  className="mb-2 block text-sm font-medium text-gray-700"
                >
                  {t('whatChanges')}
                </label>
                <textarea
                  id="quote-changes"
                  value={changeMessage}
                  onChange={(e) => setChangeMessage(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  // 16px on a phone: Safari zooms the page into a smaller field.
                  className="w-full rounded-lg border border-gray-300 p-3 text-base focus:border-blue-500 focus:ring-1 focus:ring-blue-500 sm:text-sm"
                  placeholder={t('changePlaceholder')}
                />
                <div className="mt-3 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('idle')
                      setChangeMessage('')
                      setProblem(null)
                    }}
                    disabled={submitting}
                    className="min-h-11 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuoteResponse('changes_requested', changeMessage)}
                    disabled={submitting || !changeMessage.trim()}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                    style={{ backgroundColor: primaryColor }}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <MessageSquare className="h-4 w-4" />
                    )}
                    {t('submitRequest')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {!settledOnOpening && state !== 'waiting' && <div className="mt-8">{settledNotice()}</div>}

        {/* Torqvoice branding near totals */}
        {showTorqvoiceBranding && (
          <div className="mt-3 flex items-center justify-end gap-1.5 print:hidden">
            <span className="text-xs text-gray-400">{tc('poweredBy')}</span>
            <img src="/torqvoice_app_logo.png" alt="Torqvoice" className="h-3.5 w-3.5" />
            <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
              Torqvoice
            </span>
          </div>
        )}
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

      <div className="mt-4 flex items-center justify-center gap-1.5 print:hidden">
        {showTorqvoiceBranding ? (
          <>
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
          </>
        ) : (
          <p className="text-center text-xs text-gray-400">{shopName}</p>
        )}
      </div>
      {expiryNote}

      {/* Image Carousel Modal */}
      {carouselIndex !== null && imageAttachments[carouselIndex] && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <button
            type="button"
            onClick={closeCarousel}
            className="absolute top-3 right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 sm:top-4 sm:right-4"
          >
            <X className="h-5 w-5" />
          </button>

          {imageAttachments.length > 1 && (
            <div className="absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/50 px-3 py-1 text-sm font-medium text-white sm:top-4">
              {carouselIndex + 1} / {imageAttachments.length}
            </div>
          )}

          {carouselIndex > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                prevImage()
              }}
              className="absolute left-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 sm:left-4 sm:h-12 sm:w-12"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
          )}

          {carouselIndex < imageAttachments.length - 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                nextImage()
              }}
              className="absolute right-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 sm:right-4 sm:h-12 sm:w-12"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          )}

          <div
            className="flex max-h-[85vh] max-w-[90vw] flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={imageAttachments[carouselIndex].fileUrl}
              alt={
                imageAttachments[carouselIndex].description ||
                imageAttachments[carouselIndex].fileName
              }
              className="max-h-[80vh] max-w-full rounded-lg object-contain"
              draggable={false}
            />
            {imageAttachments[carouselIndex].description && (
              <p className="mt-2 max-w-md text-center text-sm text-white/80">
                {imageAttachments[carouselIndex].description}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
