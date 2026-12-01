import 'server-only'

import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { visitConditionMapIn } from '@/features/condition-map/Lib/loadMarks.server'
import { certificateDocuments } from '@/features/inspections/Lib/certificateDocuments'
import { isDefect } from '@/features/inspections/Lib/conditions'
import type {
  InspectionResultItem,
  InspectionResults,
} from '@/features/inspections/Lib/inspectionResults'
import { assembleCertificatePrint } from '@/features/inspections/Pdf/assembleCertificatePrint'
import type {
  CertificatePrintData,
  CertificatePrintItem,
} from '@/features/inspections/Pdf/buildCertificatePrint'
import { certificateDesignFrozen } from '@/features/inspections/Pdf/certificateDesign'
import {
  assembleInvoicePrint,
  invoiceNumberOf,
  resolveLiveDesign,
} from '@/features/invoices/Lib/assembleInvoicePrint'
import { documentCustomerId, telegramQrForPrint } from '@/features/invoices/Lib/telegramQr'
import { assembleQuotePrint, quoteNumberOf } from '@/features/quotes/Pdf/assembleQuotePrint'
import type { InvoiceData } from '@/features/vehicles/Components/invoice-pdf/types'
import { isCancelled } from '@/features/work-order-statuses/Lib/stages'
import { getAppBaseUrl } from '@/lib/app-url'
import { db } from '@/lib/db'
import { getFeatures } from '@/lib/features'
import { isOwnUploadUrl } from '@/lib/upload-url'
import type { QuotePrintData } from '../Pdf/buildQuotePrint'
import { loadPrintLabels } from '../Pdf/printLabels'
import type { DesignerRecordType } from './designerAccess'
import type { DesignerRecord } from './recordDocument'

/**
 * The document the designer was opened with, as its print builder takes it.
 *
 * Every lookup is by the record's id and the workshop's, so an id of another
 * workshop is no record at all. Everything the document could print is read,
 * not only what today's design prints: a section switched on in the canvas
 * has to show what it would print. A locked invoice is read from what it was
 * issued with, like its print.
 *
 * What travels to the browser is named field by field, here as on a share
 * page: the rows also hold costs, notes and other things no document prints.
 */

/** The picked keys of an object, and a compile error when the print learns to read another. */
function pick<T extends object>(source: T, keys: Record<keyof T, true>): T {
  const out = {} as T
  for (const key of Object.keys(keys) as (keyof T)[]) out[key] = source[key]
  return out
}

type Full<T> = { [K in keyof Required<T>]: true }

const PART: Full<InvoiceData['partItems'][number]> = {
  partNumber: true,
  name: true,
  quantity: true,
  unit: true,
  category: true,
  unitPrice: true,
  total: true,
  taxable: true,
}

const LABOR: Full<InvoiceData['laborItems'][number]> = {
  description: true,
  hours: true,
  rate: true,
  total: true,
  pricingType: true,
  taxable: true,
}

const INVOICE: Full<InvoiceData> = {
  id: true,
  title: true,
  status: true,
  description: true,
  type: true,
  serviceDate: true,
  startDateTime: true,
  invoiceDate: true,
  invoiceDueDate: true,
  shopName: true,
  techName: true,
  technician: true,
  mileage: true,
  diagnosticNotes: true,
  invoiceNotes: true,
  subtotal: true,
  taxRate: true,
  taxAmount: true,
  taxInclusive: true,
  taxComponents: true,
  taxableSubtotal: true,
  totalAmount: true,
  cost: true,
  invoiceNumber: true,
  customerReference: true,
  discountType: true,
  discountValue: true,
  discountAmount: true,
  partItems: true,
  laborItems: true,
  customFields: true,
  recordCustomFields: true,
  findings: true,
  equipment: true,
  vehiclePhoto: true,
  warrantyStatus: true,
  warrantyMonths: true,
  warrantyMileage: true,
  warrantyExpiresAt: true,
  warrantyNotes: true,
  customer: true,
  vehicle: true,
}

function invoiceData(data: InvoiceData): InvoiceData {
  return {
    ...pick(data, INVOICE),
    // The tech's notes to the workshop are not part of the sheet.
    diagnosticNotes: null,
    partItems: data.partItems.map((part) => pick(part, PART)),
    laborItems: data.laborItems.map((labor) => pick(labor, LABOR)),
  }
}

const QUOTE: Full<QuotePrintData> = {
  quoteNumber: true,
  title: true,
  description: true,
  validUntil: true,
  createdAt: true,
  subtotal: true,
  taxRate: true,
  taxAmount: true,
  taxInclusive: true,
  taxComponents: true,
  discountType: true,
  discountValue: true,
  discountAmount: true,
  totalAmount: true,
  notes: true,
  customerReference: true,
  warrantyStatus: true,
  warrantyMonths: true,
  warrantyMileage: true,
  warrantyNotes: true,
  partItems: true,
  laborItems: true,
  customer: true,
  vehicle: true,
  equipment: true,
  vehiclePhoto: true,
}

const QUOTE_PART: Full<QuotePrintData['partItems'][number]> = { ...PART, excluded: true }
const QUOTE_LABOR: Full<QuotePrintData['laborItems'][number]> = { ...LABOR, excluded: true }

function quoteData(data: QuotePrintData): QuotePrintData {
  return {
    ...pick(data, QUOTE),
    // The workshop's own note, which never prints.
    notes: null,
    partItems: data.partItems.map((part) => pick(part, QUOTE_PART)),
    laborItems: data.laborItems.map((labor) => pick(labor, QUOTE_LABOR)),
  }
}

const CHECK: Full<CertificatePrintItem> = {
  id: true,
  name: true,
  section: true,
  sectionCode: true,
  code: true,
  condition: true,
  notes: true,
  sortOrder: true,
  measuredValue: true,
  unit: true,
  textValue: true,
  inputType: true,
}

const CERTIFICATE: Full<CertificatePrintData> = {
  id: true,
  status: true,
  mileage: true,
  notes: true,
  createdAt: true,
  completedAt: true,
  severityScale: true,
  country: true,
  vehicleCategory: true,
  nextTestDue: true,
  certificateNumber: true,
  inspectorName: true,
  testLocation: true,
  template: true,
  technician: true,
  vehicle: true,
  items: true,
}

function certificateData(data: CertificatePrintData): CertificatePrintData {
  return {
    ...pick(data, CERTIFICATE),
    items: data.items.map((item) => pick(item, CHECK)),
  }
}

/** As many of each check's photos, and of all of them, as the print embeds. */
const PHOTOS_PER_CHECK = 3
const PHOTOS_PER_DOCUMENT = 40

/** A photo of this workshop's, at the address a signed-in member may open. */
function photoUrl(url: string, organizationId: string): string | null {
  const own = url.replace(/^\/api\/files\//, '/api/protected/files/')
  if (!isOwnUploadUrl(own, organizationId) || /\.(mp4|webm|mov)$/i.test(own)) return null
  return own
}

/**
 * The checks' photos by address rather than embedded: the canvas is a page
 * the browser can fetch pictures on, so none of them weighs on the page itself.
 * Defects are first in line for them, as in print (loadInspectionPhotos).
 */
function photosOf(
  items: Pick<InspectionResultItem, 'id' | 'condition' | 'sortOrder' | 'imageUrls'>[],
  organizationId: string
): Record<string, { dataUri: string }[]> {
  const photos: Record<string, { dataUri: string }[]> = {}
  let left = PHOTOS_PER_DOCUMENT
  const rank = (condition: string) => (isDefect(condition) ? 0 : 1)
  const inLine = [...items].sort(
    (a, b) => rank(a.condition) - rank(b.condition) || a.sortOrder - b.sortOrder
  )
  for (const item of inLine) {
    const urls = (item.imageUrls ?? [])
      .map((url) => photoUrl(url, organizationId))
      .filter((url): url is string => url !== null)
      .slice(0, Math.min(PHOTOS_PER_CHECK, left))
    if (urls.length === 0) continue
    left -= urls.length
    photos[item.id] = urls.map((dataUri) => ({ dataUri }))
  }
  return photos
}

function resultsForCanvas(
  results: InspectionResults | null | undefined,
  organizationId: string
): InspectionResults | null {
  if (!results) return null
  return {
    severityScale: results.severityScale,
    country: results.country,
    items: results.items.map((item) => pick<CertificatePrintItem>(item, CHECK)),
    itemPhotos: photosOf(
      results.items.filter((item) => isDefect(item.condition)),
      organizationId
    ),
  }
}

/** The Torqvoice mark by address, where the print embeds it. */
const brandingMark = (present: boolean) => (present ? '/torqvoice_app_logo.png' : undefined)

interface LoadOptions {
  organizationId: string
  /** The right to change a locked invoice's look; see reapplyDesignToInvoice. */
  isAdmin: boolean
}

export async function loadDesignerRecord(
  type: DesignerRecordType,
  id: string,
  options: LoadOptions
): Promise<DesignerRecord | null> {
  if (type === 'invoice') return loadInvoice(id, options)
  if (type === 'quote') return loadQuote(id, options)
  return loadCertificate(id, options)
}

const backPath = (kind: string, organizationId: string, token: string | null | undefined) =>
  token ? `/share/${kind}/${organizationId}/${encodeURIComponent(token)}` : null

async function loadInvoice(
  id: string,
  { organizationId, isAdmin }: LoadOptions
): Promise<DesignerRecord | null> {
  const owned = await db.serviceRecord.findFirst({
    where: { id, organizationId },
    select: { id: true },
  })
  if (!owned) return null
  const assembly = await assembleInvoicePrint(owned.id, {
    content: 'all',
    inspectionResults: 'rows',
  })
  if (!assembly || assembly.organizationId !== organizationId) return null
  const { record, settingsMap, org, data } = assembly

  const locale = await resolveDocumentLocale(organizationId)
  const customerRow = record.customer ?? record.vehicle?.customer ?? null
  const [labels, conditionMap, features, telegramQr, design] = await Promise.all([
    // Without the workshop's own caption for its number, which is edited on
    // the canvas and laid over these there.
    loadPrintLabels(locale, { ...assembly.labelSettings, 'workshop.orgNumberLabel': '' }),
    visitConditionMapIn(organizationId, assembly.conditionMap, locale),
    getFeatures(organizationId),
    // The code the block would print, whether or not it is on today.
    telegramQrForPrint(
      organizationId,
      { sections: [{ id: 'telegram_qr', visible: true, order: 0 }] },
      documentCustomerId(record)
    ),
    resolveLiveDesign(organizationId, settingsMap, record, customerRow?.invoiceDesignId),
  ])

  const seen = new Set<string>()
  const attached = record.attachments
    .filter((file) => file.includeInInvoice !== false)
    .filter((file) => (seen.has(file.fileName) ? false : (seen.add(file.fileName), true)))
  const isPdf = (file: { fileType: string }) => file.fileType === 'application/pdf'

  const locked = assembly.designFrozen
  return {
    type: 'invoice',
    id: record.id,
    number: invoiceNumberOf(record),
    customer: data.customer?.name ?? data.vehicle?.customer?.name ?? null,
    locked,
    backPath: backPath('invoice', organizationId, record.publicToken),
    design: design.id ? { id: design.id, name: design.name ?? '' } : null,
    // Not for a cancelled invoice, which stays as it went out, nor for one
    // whose own choice is not what it resolves to: handing that choice back
    // would not print it.
    update:
      locked &&
      isAdmin &&
      !isCancelled(record.status) &&
      (record.designId === null || record.designId === design.id)
        ? { designId: record.designId }
        : null,
    content: {
      type: 'invoice',
      input: {
        data: invoiceData(data),
        workshop: assembly.workshop,
        invoiceSettings: assembly.invoiceSettings,
        paymentSummary: assembly.paymentSummary,
        pdfAttachmentNames: attached.filter(isPdf).map((file) => file.fileName),
        otherAttachmentNames: attached
          .filter((file) => !isPdf(file) && !file.fileType.startsWith('image/'))
          .map((file) => file.fileName),
        signer: assembly.signer,
        torqvoiceLogoDataUri: brandingMark(!features.brandingRemoved),
        portalUrl:
          settingsMap['portal.enabled'] === 'true'
            ? `${getAppBaseUrl()}/portal/${org?.portalSlug || organizationId}`
            : undefined,
        telegramQrDataUri: telegramQr?.dataUri,
        telegramLabel: labels.telegramConnect,
        labels,
        locale,
        conditionMap,
        inspectionResults: resultsForCanvas(assembly.inspectionResults, organizationId),
      },
    },
  }
}

async function loadQuote(
  id: string,
  { organizationId }: LoadOptions
): Promise<DesignerRecord | null> {
  const locale = await resolveDocumentLocale(organizationId)
  const assembly = await assembleQuotePrint(id, organizationId, locale, { content: 'all' })
  if (!assembly) return null
  const { quote } = assembly
  const { template: _template, layoutConfig: _layout, ...input } = assembly.input

  const seen = new Set<string>()
  const attached = quote.attachments
    .filter((file) => file.includeInInvoice !== false)
    .filter((file) => (seen.has(file.fileName) ? false : (seen.add(file.fileName), true)))
  const isPdf = (file: { fileType: string }) => file.fileType === 'application/pdf'

  return {
    type: 'quote',
    id: quote.id,
    number: quoteNumberOf(quote),
    customer: quote.customer?.name ?? null,
    locked: false,
    backPath: backPath('quote', organizationId, quote.publicToken),
    design: null,
    update: null,
    content: {
      type: 'quote',
      input: {
        ...input,
        data: quoteData(input.data),
        torqvoiceLogoDataUri: brandingMark(Boolean(input.torqvoiceLogoDataUri)),
        pdfAttachmentNames: attached.filter(isPdf).map((file) => file.fileName),
        otherAttachmentNames: attached
          .filter((file) => !isPdf(file) && !file.fileType.startsWith('image/'))
          .map((file) => file.fileName),
        inspectionResults: resultsForCanvas(input.inspectionResults, organizationId),
      },
    },
  }
}

async function loadCertificate(
  id: string,
  { organizationId }: LoadOptions
): Promise<DesignerRecord | null> {
  const assembly = await assembleCertificatePrint({
    inspectionId: id,
    organizationId,
    locale: await resolveDocumentLocale(organizationId),
    audience: 'workshop',
  })
  if (!assembly) return null
  const { inspection, input, settingsMap } = assembly
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { portalSlug: true },
  })

  return {
    type: 'certificate',
    id: inspection.id,
    number: inspection.certificateNumber || inspection.id.slice(-8).toUpperCase(),
    customer: inspection.vehicle.customer?.name ?? null,
    locked: await certificateDesignFrozen(organizationId, inspection),
    backPath: backPath('inspection', organizationId, inspection.publicToken),
    design: null,
    update: null,
    content: {
      type: 'certificate',
      input: {
        ...input,
        data: certificateData(input.data),
        torqvoiceLogoDataUri: brandingMark(Boolean(input.torqvoiceLogoDataUri)),
        portalUrl:
          settingsMap['portal.enabled'] === 'true'
            ? `${getAppBaseUrl()}/portal/${org?.portalSlug || organizationId}`
            : undefined,
        itemPhotos: photosOf(
          inspection.items.filter((item) => item.condition !== 'not_inspected'),
          organizationId
        ),
        overviewPhotos: inspection.attachments
          .filter((file) => file.fileType.startsWith('image/'))
          .flatMap((file) => {
            const dataUri = photoUrl(file.fileUrl, organizationId)
            return dataUri ? [{ dataUri, caption: file.description }] : []
          })
          .slice(0, 12),
        attachedDocuments: certificateDocuments(inspection.attachments).map(
          (file) => file.fileName
        ),
      },
    },
  }
}
