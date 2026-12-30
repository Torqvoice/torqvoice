import { resolveCurrencyCode, resolveCurrencyFormat } from '@/lib/currencies'
import { meterLine } from '@/features/meters/Lib/meterValue'
import {
  DEFAULT_DATE_FORMAT,
  DEFAULT_TIME_FORMAT,
  formatCurrency,
  formatDateForPdf,
  formatDateTime,
} from '@/lib/format'
import { documentLaborLines, isShopFeeLine } from '@/features/settings/Lib/shopFee'
import { documentNumbers, serviceTypeName } from '@/lib/document-numbers'
import { calculateTotals, discountAmountFor } from '@/lib/tax'
import { parseTaxComponents } from '@/lib/tax-components'
import { descriptionLines } from '@/features/calendar/Lib/appointment'
import { taxLines } from './taxLines'
import { printFigures } from './printFigures'
import {
  getDefaultLayout,
  isCustomFieldId,
  mergeWithDefaults,
  toCustomFieldId,
  type InvoiceLayoutConfig,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { customFieldLine } from '@/features/custom-fields/Lib/customFieldText'
import { BASE_FONT_SIZE } from '@/features/vehicles/Components/invoice-pdf/styles'
import type {
  InvoiceData,
  InvoiceSettingsProps,
  TemplateConfig,
  WorkshopInfo,
} from '@/features/vehicles/Components/invoice-pdf/types'
import {
  buildDocumentSpec,
  frameShadowWidth,
  mixColors,
  type DocumentData,
  type DocumentTheme,
  type TotalLine,
} from '../Spec/buildSpec'
import type { DocumentSpec } from '../Spec/documentSpec'
import { warrantyForPrint } from './warrantyPrint'
import { equipmentForPrint } from './equipmentPrint'
import { type ConditionMapLabels, conditionMapForPrint } from '@/features/condition-map/Lib/print'
import type { ConditionMarkData } from '@/features/condition-map/Lib/marks'
import { typeKeyLine } from '@/features/vehicles/Lib/typeKey'
import { fleetNumberLine } from '@/features/vehicles/Lib/fleetNumber'
import {
  type InspectionResults,
  inspectionResultsForPrint,
} from '@/features/inspections/Lib/inspectionResults'
import { vehicleName as vehicleNameOf } from '@/lib/vehicle-name'

/**
 * A job as the sheet the customer signs and the technician works from.
 *
 * The same record the invoice prints, read while the job is still open: the
 * customer and the car, what they came in with, the work and the parts with
 * their prices, and the totals they are agreeing to, with a line for their
 * pen at the bottom. Nothing of the bill (payments, bank details, a due
 * date) is here, because none of it exists yet. The sheet is never frozen:
 * every print says the job as it stands and the date it was printed.
 */

/** What the work order carries beyond what the invoice's data already says. */
export interface WorkOrderJob {
  /** The job's number as the strip prints it. */
  orderNumber: string
  /** The status in the reader's words: the workshop's own name for it, or the stage. */
  statusLabel: string
  workBay?: string | null
  /**
   * Everybody else on the job with its technician, by name. The sheet is the
   * workshop's own paper, so it says who is working the job; the invoice the
   * customer gets keeps to the one technician.
   */
  helperNames?: string[]
  promisedAt?: Date | string | null
  /** What the customer came in with, in the order they said it. */
  concerns: { description: string; correction?: string | null }[]
  /** A code that opens this job on a phone, when the layout prints one. */
  qrDataUri?: string
  /** When the sheet was printed, which the footer and the signature date say. */
  printedAt: Date
  /**
   * The vehicle's condition marks: what the customer acknowledges was there
   * at drop-off. This visit's print in colour, earlier open ones in grey.
   */
  conditionMarks?: ConditionMarkData[]
  /** The inspection linked to the job, whose marks are this visit's too. */
  linkedInspectionId?: string | null
  /** When the job was opened: a later visit's marks are not its history. */
  openedAt?: Date | string | null
  bodyType?: string | null
  conditionMapLabels?: ConditionMapLabels
  /**
   * The checks of the inspection linked to the job, for the result sections
   * a design can switch on. As they stand at this print, graded or not.
   */
  linkedInspection?: InspectionResults | null
}

export interface WorkOrderPrintInput {
  data: InvoiceData
  job: WorkOrderJob
  workshop?: WorkshopInfo
  invoiceSettings?: InvoiceSettingsProps
  logoDataUri?: string
  /** Who signs for the workshop: whoever opened the job, with their saved signature. */
  signer?: { name: string; dataUri?: string }
  template?: TemplateConfig
  torqvoiceLogoDataUri?: string
  labels?: Record<string, string>
  /** The document's language, the one its labels are in; numbers are written its way. */
  locale?: string
}

/**
 * The supplier block on a work order: who the job is for and the numbers
 * that name them. No account and no payment reference, because nothing is
 * owed yet; the block prints only for a design that switches it on.
 */
function workOrderSupplier(
  shopName: string,
  address: string | undefined,
  settings: InvoiceSettingsProps | undefined,
  L: (key: string, fallback: string) => string
): DocumentData['payment'] {
  const payment: DocumentData['payment'] = []
  if (shopName)
    payment.push({ id: 'company_name', label: L('companyNameLabel', 'Company'), value: shopName })
  if (address)
    payment.push({ id: 'company_address', label: L('addressLabel', 'Address'), value: address })
  if (settings?.orgNumber) {
    payment.push({
      id: 'org_number',
      label: L('orgNumberLabel', 'Org. Number'),
      value: settings.orgNumber,
    })
  }
  if (settings?.vatNumber) {
    payment.push({
      id: 'vat_number',
      label: L('vatNumberLabel', 'VAT Number'),
      value: settings.vatNumber,
    })
  }
  return payment
}

function fillTemplate(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((str, [key, val]) => str.replace(`{${key}}`, val), template)
}

/** A plain note as the rich-text block expects it: paragraphs, nothing else. */
export function plainTextHtml(text: string | null | undefined): string | undefined {
  const trimmed = text?.trim()
  if (!trimmed) return undefined
  const escapeText = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return trimmed
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeText(paragraph).replace(/\n/g, '<br/>')}</p>`)
    .join('')
}

/**
 * A job's description as the print takes it: plain text. One booked from the
 * calendar before the conditions took its place was kept as rich text, and
 * would print with its tags showing; it prints as its lines instead.
 */
export function printedDescription(text: string | null | undefined): string | null | undefined {
  if (
    !text ||
    !/<\/?(p|br|ul|ol|li|h[1-6]|div|blockquote|strong|em|u|s|a|span)\b[^>]*>/i.test(text)
  ) {
    return text
  }
  return descriptionLines(text).join('\n')
}

/**
 * The layout the print follows: the saved work order design filled out with
 * the work order's defaults, and any custom field no section claims put in
 * the extras panel rather than lost.
 */
function resolveLayout(input: WorkOrderPrintInput): InvoiceLayoutConfig {
  const saved = input.template?.layoutConfig
  const layout = saved
    ? mergeWithDefaults({ ...saved, documentType: 'work_order' })
    : getDefaultLayout('work_order')

  let sections = layout.sections
  const assigned = new Set(
    sections.flatMap((s) => (s.fields ?? []).filter((f) => isCustomFieldId(f.id)).map((f) => f.id))
  )
  const unassigned = (input.data.customFields ?? [])
    .map((cf) => toCustomFieldId(cf.fieldId))
    .filter((id) => !assigned.has(id))
  if (unassigned.length) {
    sections = sections.map((section) =>
      section.id === 'general'
        ? {
            ...section,
            fields: [...(section.fields ?? []), ...unassigned.map((id) => ({ id, visible: true }))],
          }
        : section
    )
  }
  return { ...layout, sections }
}

/** Whether the layout prints the code that opens the job on a phone. */
export function workOrderQrWanted(layout: Pick<InvoiceLayoutConfig, 'sections'>): boolean {
  return layout.sections.some((s) => s.id === 'job_qr' && s.visible)
}

export function buildWorkOrderPrintSpec(input: WorkOrderPrintInput): DocumentSpec {
  const { workshop, invoiceSettings, template, job } = input
  const data = { ...input.data, laborItems: documentLaborLines(input.data.laborItems) }
  const labels = input.labels ?? {}
  const nums = documentNumbers(input.locale)
  const L = (key: string, fallback: string) => labels[key] || fallback

  const layout = resolveLayout(input)
  const doc = layout.document ?? {}

  const cc = resolveCurrencyCode(invoiceSettings?.currencyCode)
  const cf: 'symbol' | 'code' = resolveCurrencyFormat(invoiceSettings?.currencyFormat)
  const money = (value: number) => formatCurrency(value, cc, cf)
  const taxRate = data.taxRate
  const taxInclusive = data.taxInclusive ?? false
  // A workshop may print each line with tax in it, the way a consumer
  // receipt reads: the lines then sum to the subtotal, and the tax row says
  // how much of that is tax rather than adding it on. Either way a line left
  // out of the tax prints as entered; see printFigures.
  const linesInclTax = invoiceSettings?.lineItemsInclTax === true && taxRate > 0
  const figures = printFigures({
    taxRate,
    taxInclusive,
    linesInclTax,
    parts: data.partItems,
    labor: data.laborItems,
  })
  const shown = figures.shown

  const computedSubtotal = figures.partsTotal + figures.laborTotal
  const computedDiscount = discountAmountFor(
    computedSubtotal,
    data.discountType,
    data.discountValue
  )
  const { totalAmount: computedTotal } = calculateTotals({
    subtotal: computedSubtotal,
    discountAmount: computedDiscount,
    taxRate,
    taxInclusive,
    taxableSubtotal: figures.taxableSubtotal,
  })
  const displayTotal =
    data.totalAmount > 0 ? data.totalAmount : computedTotal > 0 ? computedTotal : data.cost

  const df = invoiceSettings?.dateFormat || DEFAULT_DATE_FORMAT
  const tz = invoiceSettings?.timezone || undefined
  const day = (value: Date | string) => formatDateForPdf(value, df, tz, input.locale)
  const timeFormat = invoiceSettings?.timeFormat === '24h' ? '24h' : DEFAULT_TIME_FORMAT
  const moment = (value: Date | string) => formatDateTime(value, df, timeFormat, tz, input.locale)
  const openedOn = day(data.startDateTime ?? data.serviceDate)
  const printedOn = day(job.printedAt)

  const shopDisplayName = workshop?.name || data.shopName || 'Torqvoice'
  const customer = data.customer ?? data.vehicle?.customer
  const vehicleName = data.vehicle ? `${vehicleNameOf(data.vehicle)}` : ''
  // The technician first, then whoever is on the job with them.
  const tech = [data.technician?.name || data.techName || '', ...(job.helperNames ?? [])]
    .filter(Boolean)
    .join(', ')
  const unit = invoiceSettings?.unitSystem === 'metric' ? L('km', 'km') : L('mi', 'mi')

  const fields: Record<string, string> = {
    customer_name: customer?.name || '',
    customer_company: customer?.company || '',
    customer_address: customer?.address || '',
    customer_email: customer?.email || '',
    customer_phone: customer?.phone || '',
    customer_tax_id: customer?.taxId ? `${L('customerTaxId', 'Tax ID')}: ${customer.taxId}` : '',
    // Empty for a job without one, and for a workshop that has the field off:
    // the value is taken away before it reaches here.
    customer_reference: data.customerReference
      ? `${L('customerReference', 'Your reference / PO')}: ${data.customerReference}`
      : '',
    vehicle_name: vehicleName,
    vin: data.vehicle?.vin ? fillTemplate(L('vin', 'VIN: {vin}'), { vin: data.vehicle.vin }) : '',
    hsn_tsn: typeKeyLine(data.vehicle, labels.typeKey),
    // Empty for a vehicle without one, and for a workshop that has the field off.
    fleet_number: fleetNumberLine(data.vehicle, labels.fleetNumber),
    // One line per meter, in the workshop's order; empty without readings.
    meter_readings: (data.vehicle?.meterReadings ?? [])
      .map((meter) => meterLine(meter, nums.meter))
      .join('\n'),
    license_plate: data.vehicle?.licensePlate
      ? fillTemplate(L('plate', 'Plate: {plate}'), { plate: data.vehicle.licensePlate })
      : '',
    mileage: data.mileage
      ? `${fillTemplate(L('mileage', 'Mileage: {mileage}'), {
          mileage: nums.distance(data.mileage),
        })} ${unit}`
      : '',
    service_title: data.title || '',
    service_type: data.vehicle
      ? fillTemplate(L('type', 'Type: {type}'), { type: serviceTypeName(data.type, labels) })
      : '',
    tech_name: tech ? fillTemplate(L('tech', 'Tech: {tech}'), { tech }) : '',
    // The facts of the job, each already worded as its own line.
    status: job.statusLabel
      ? fillTemplate(L('status', 'Status: {status}'), { status: job.statusLabel })
      : '',
    technician: tech ? fillTemplate(L('technician', 'Technician: {tech}'), { tech }) : '',
    scheduled: data.startDateTime
      ? fillTemplate(L('scheduled', 'Scheduled: {date}'), { date: moment(data.startDateTime) })
      : '',
    promised: job.promisedAt
      ? fillTemplate(L('promised', 'Promised: {date}'), { date: moment(job.promisedAt) })
      : '',
    work_bay: job.workBay ? fillTemplate(L('workBay', 'Bay: {bay}'), { bay: job.workBay }) : '',
    company_name: shopDisplayName,
    company_slogan: workshop?.slogan?.trim() || '',
    company_address: workshop?.address || '',
    company_phone: workshop?.phone
      ? fillTemplate(L('tel', 'Tel: {phone}'), { phone: workshop.phone })
      : '',
    company_email: workshop?.email || '',
    company_org_number:
      invoiceSettings?.showOrgNumber && invoiceSettings?.orgNumber
        ? fillTemplate(L('org', 'Org: {org}'), { org: invoiceSettings.orgNumber })
        : '',
    company_vat_number: invoiceSettings?.vatNumber
      ? fillTemplate(L('vat', 'VAT: {vat}'), { vat: invoiceSettings.vatNumber })
      : '',
    bank_account: '',
    // Every print says when it was taken, because the job keeps moving.
    footer_note: `${invoiceSettings?.footerNote || shopDisplayName} · ${fillTemplate(
      L('printedOn', 'Printed {date}'),
      { date: printedOn }
    )}`,
  }
  for (const cfEntry of [...(data.customFields ?? []), ...(data.recordCustomFields ?? [])]) {
    if (cfEntry.value === '' || cfEntry.value == null) continue
    fields[toCustomFieldId(cfEntry.fieldId)] = customFieldLine(cfEntry, {
      labels,
      dateFormat: df,
      timezone: tz,
      locale: input.locale,
    })
  }

  const items: DocumentData['items'] = [
    ...data.laborItems.map((l, i) => ({
      n: String(i + 1),
      qty: nums.count(l.hours),
      unit: l.pricingType === 'service' || isShopFeeLine(l) ? L('unit', 'unit') : L('hrs', 'hrs'),
      desc: l.description,
      price: money(shown(l.rate, l.taxable !== false)),
      total: money(shown(l.total, l.taxable !== false)),
    })),
    ...data.partItems.map((p, i) => ({
      n: String(data.laborItems.length + i + 1),
      // The list has a column of its own for the unit.
      qty: nums.count(p.quantity),
      unit: p.unit || '',
      desc: p.name,
      sub: p.partNumber || undefined,
      price: money(shown(p.unitPrice, p.taxable !== false)),
      total: money(shown(p.total, p.taxable !== false)),
    })),
  ]
  const parts: DocumentData['parts'] = data.partItems.map((p) => ({
    ref: p.partNumber || '-',
    desc: p.name,
    qty: nums.quantity(p.quantity, p.unit),
    price: money(shown(p.unitPrice, p.taxable !== false)),
    total: money(shown(p.total, p.taxable !== false)),
  }))
  const labor: DocumentData['labor'] = data.laborItems.map((l) => {
    const isService = l.pricingType === 'service' || isShopFeeLine(l)
    return {
      desc: l.description,
      qty: isService
        ? `${nums.count(l.hours)} ${L('unit', 'unit')}`
        : `${nums.count(l.hours)} ${L('hrs', 'hrs')}`,
      rate: isService
        ? money(shown(l.rate, l.taxable !== false))
        : fillTemplate(L('ratePerHour', '{rate}/hr'), {
            rate: money(shown(l.rate, l.taxable !== false)),
          }),
      total: money(shown(l.total, l.taxable !== false)),
    }
  })

  // The board copy's list: the work without its prices, a fee left out
  // because nobody ticks off a fee.
  const checklist = data.laborItems
    .filter((l) => !isShopFeeLine(l))
    .map((l) => ({
      label: l.description,
      detail:
        l.pricingType === 'service'
          ? undefined
          : l.hours
            ? `${nums.count(l.hours)} ${L('hrs', 'hrs')}`
            : undefined,
    }))

  const severityLabels: Record<string, string> = {
    urgent: L('findingSeverityUrgent', 'Urgent'),
    needs_work: L('findingSeverityNeedsWork', 'Needs Work'),
    monitor: L('findingSeverityMonitor', 'Monitor'),
  }
  const severityColors: Record<string, string> = {
    urgent: '#ef4444',
    needs_work: '#f59e0b',
    monitor: '#3b82f6',
  }
  const findings: DocumentData['findings'] = (data.findings ?? []).map((f) => ({
    severity: severityLabels[f.severity] || f.severity,
    color: severityColors[f.severity] || '#666666',
    description: f.description,
    notes: f.notes || '',
  }))

  // The same ladder the invoice prints, without the payments: nothing has
  // been paid on a job that is still open.
  const itemsTableVisible = layout.sections.some((s) => s.id === 'items_table' && s.visible)
  const totals: TotalLine[] = []
  if (!itemsTableVisible && data.partItems.length > 0) {
    totals.push({ label: L('parts', 'Parts'), value: money(figures.partsShown), kind: 'line' })
  }
  if (!itemsTableVisible && data.laborItems.length > 0) {
    totals.push({ label: L('labor', 'Labor'), value: money(figures.laborShown), kind: 'line' })
  }
  const displaySubtotal = figures.subtotalShown(data.subtotal)
  if (displaySubtotal > 0) {
    totals.push({
      label: linesInclTax
        ? L('subtotalInclTax', 'Subtotal (incl. tax)')
        : L('subtotal', 'Subtotal'),
      value: money(displaySubtotal),
      kind: 'line',
    })
  }
  const displayDiscount = figures.discountShown(data.discountAmount ?? 0, data.subtotal)
  if (displayDiscount > 0) {
    totals.push({
      label:
        data.discountType === 'percentage'
          ? fillTemplate(L('discountPercent', 'Discount ({percent}%)'), {
              percent: nums.count(data.discountValue ?? 0),
            })
          : L('discount', 'Discount'),
      value: money(-displayDiscount),
      kind: 'discount',
    })
  }
  totals.push(
    ...taxLines({
      taxRate,
      taxAmount: data.taxAmount,
      components: parseTaxComponents(data.taxComponents),
      linesInclTax,
      labels,
      money,
      percent: nums.count,
      taxableAmount: figures.taxableAmount(data.subtotal, data.discountAmount ?? 0),
    })
  )
  totals.push({ label: L('total', 'Total'), value: money(displayTotal), kind: 'total' })

  // The car's condition as this visit recorded it: the job's drop-off and
  // the inspection linked to it. Marks from earlier visits ride along in grey
  // when the section allows them, but only beside this visit's own: a job
  // that noted nothing prints no map at all, rather than an unrelated
  // check-in's findings under its own heading.
  const mapSection = layout.sections.find((s) => s.id === 'condition_map')
  const conditionMap =
    job.conditionMarks && job.conditionMapLabels
      ? conditionMapForPrint({
          bodyType: job.bodyType,
          marks: job.conditionMarks,
          scope: {
            serviceRecordId: data.id,
            linkedInspectionId: job.linkedInspectionId,
            openedAt: job.openedAt,
          },
          requireOwn: true,
          includePrevious:
            mapSection?.fields?.find((f) => f.id === 'previous_marks')?.visible !== false,
          labels: job.conditionMapLabels,
          width: 515 - 2 * (doc.margin ?? 40) + 80,
          // A workshop that checks cars in on paper prints the empty sheet
          // for a job with nothing marked yet.
          blank: mapSection?.fields?.find((f) => f.id === 'blank_sheet')?.visible === true,
        })
      : null

  const documentData: DocumentData = {
    fields,
    logoUrl: input.logoDataUri,
    labels,
    meta: {
      title: L('title', 'WORK ORDER'),
      number: job.orderNumber,
      customerNumber: customer?.customerNumber ?? undefined,
      date: openedOn,
      plate: data.vehicle?.licensePlate ?? undefined,
    },
    items,
    parts,
    labor,
    findings,
    totals,
    notes: { html: data.invoiceNotes ?? undefined },
    warranty: warrantyForPrint(data, {
      labels,
      locale: input.locale,
      unitSystem: invoiceSettings?.unitSystem,
      expires: data.warrantyExpiresAt ? day(data.warrantyExpiresAt) : undefined,
    }),
    payment: workOrderSupplier(shopDisplayName, workshop?.address, invoiceSettings, L),
    branding: input.torqvoiceLogoDataUri ? { logoDataUri: input.torqvoiceLogoDataUri } : undefined,
    sectionLabels: {
      customer: L('customer', 'Customer'),
      vehicle: L('vehicle', 'Vehicle'),
      service: L('service', 'Service'),
      job_details: L('jobDetails', 'Job details'),
      general: L('customFieldsTitle', 'Additional Information'),
      findings: L('findings', 'Findings'),
      condition_map: L('conditionMapTitle', 'Vehicle condition'),
      defects: L('deficiencies', 'Deficiencies found'),
      results_table: L('allResults', 'All results'),
    },
    conditionMap: conditionMap ?? undefined,
    // What the linked inspection has found so far, for the certificate's two
    // result blocks. Built only for a design that prints one of them; each
    // block then decides for itself what an inspection with nothing wrong,
    // or with nothing graded yet, prints.
    certificate: inspectionResultsForPrint(layout, job.linkedInspection, labels),
    // Both lists; the Equipment section picks one, where a design places it.
    equipment: equipmentForPrint(data.equipment, { dateFormat: df, locale: input.locale }),
    // Only where the design prints it; the Vehicle block places it.
    vehiclePhoto: data.vehiclePhoto,
    workOrder: {
      concerns: job.concerns.map((concern) => ({
        description: concern.description,
        detail: concern.correction?.trim() || undefined,
      })),
      description: { html: plainTextHtml(printedDescription(data.description)) },
      checklist,
      qr: job.qrDataUri
        ? { dataUri: job.qrDataUri, label: L('scanToOpen', 'Scan to open this work order') }
        : undefined,
    },
    signature: {
      heading: L('signature', 'Signature'),
      name: input.signer?.name ?? '',
      nameCaption: L('signedBy', 'Signed by'),
      date: printedOn,
      dateCaption: L('signatureDate', 'Date'),
      image: input.signer?.dataUri,
      customerName: customer?.name ?? '',
      customerCaption: L('customerSignature', 'Customer signature'),
    },
  }

  const primary = template?.primaryColor || '#d97706'
  const headerStyle = template?.headerStyle || 'standard'
  const banded = headerStyle === 'framed' || headerStyle === 'modern'
  const text = template?.textColor || '#111827'
  const background = template?.backgroundColor || '#ffffff'

  const theme: DocumentTheme = {
    primary,
    background,
    text,
    muted: template?.textColor ? mixColors(text, background, 0.42) : '#6b7280',
    accent: doc.accentColor || primary,
    companyText: template?.companyTextColor || (banded ? '#ffffff' : primary),
    fontFamily: doc.fontFamily || template?.fontFamily || 'Helvetica',
    fontSize: doc.fontSize ?? BASE_FONT_SIZE,
    margin: doc.margin ?? 40,
    rowPadding: doc.rowPadding ?? 5,
    stripes: doc.stripes !== false,
    stripeColor: doc.stripeColor || mixColors(background, text, 0.045),
    headerStyle,
    frameSide: template?.frameSide === 'right' ? 'right' : 'left',
    frameBorderColor: template?.frameBorderColor || undefined,
    frameShadow: frameShadowWidth(template?.frameShadow),
    frameRadius: template?.frameRadius ?? 0,
    logoSize: template?.logoSize ?? 100,
    // A work order never printed through the classic renderer.
    classic: false,
  }

  return buildDocumentSpec(layout, theme, documentData)
}
