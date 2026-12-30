import { resolveCurrencyCode, resolveCurrencyFormat } from '@/lib/currencies'
import { meterLine } from '@/features/meters/Lib/meterValue'
import { DEFAULT_DATE_FORMAT, formatCurrency, formatDateForPdf } from '@/lib/format'
import { documentLaborLines, isShopFeeLine } from '@/features/settings/Lib/shopFee'
import { documentNumbers, serviceTypeName } from '@/lib/document-numbers'
import { balanceAfterPayments } from '@/lib/money'
import { calculateTotals, discountAmountFor } from '@/lib/tax'
import { parseTaxComponents } from '@/lib/tax-components'
import { taxLines } from './taxLines'
import { printFigures } from './printFigures'
import { LABOR_GROUP, lineGroupsFor, partGroupKey } from './lineGroups'
import { withUnassignedCustomFields } from './unassignedCustomFields'
import {
  getDefaultInvoiceLayout,
  isDesignerLayout,
  mergeWithDefaults,
  toCustomFieldId,
  type InvoiceLayoutConfig,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { customFieldLine } from '@/features/custom-fields/Lib/customFieldText'
import { BASE_FONT_SIZE } from '@/features/vehicles/Components/invoice-pdf/styles'
import type {
  InvoiceData,
  InvoiceSettingsProps,
  PaymentSummary,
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
import { typeKeyLine } from '@/features/vehicles/Lib/typeKey'
import { fleetNumberLine } from '@/features/vehicles/Lib/fleetNumber'
import {
  type VisitConditionMap,
  visitConditionMapForPrint,
} from '@/features/condition-map/Lib/print'
import {
  type InspectionResults,
  inspectionResultsForPrint,
} from '@/features/inspections/Lib/inspectionResults'
import { vehicleName as vehicleNameOf } from '@/lib/vehicle-name'
import {
  isRefund,
  type PaymentMethod,
  paymentMethodLabel,
} from '@/features/payments/Lib/paymentMethod'

/** Each method's label key in `pdf.json`, with the English it falls back to. */
const PAYMENT_METHOD_LABELS: Record<PaymentMethod, [string, string]> = {
  cash: ['paymentMethodCash', 'Cash'],
  card: ['paymentMethodCard', 'Card'],
  transfer: ['paymentMethodTransfer', 'Bank transfer'],
  other: ['paymentMethodOther', 'Other'],
}

/**
 * A real job, expressed as the document the designer edits.
 *
 * Everything the old PDF components computed for themselves — net prices,
 * dates, discounts, payments, custom fields, translated labels — is computed
 * once here and handed to the generator as plain strings. From that point on
 * the invoice prints through exactly the pipeline the designer previews, so
 * what the workshop arranged is what the customer receives.
 */

export interface InvoicePrintInput {
  data: InvoiceData
  workshop?: WorkshopInfo
  invoiceSettings?: InvoiceSettingsProps
  paymentSummary?: PaymentSummary
  pdfAttachmentNames?: string[]
  otherAttachmentNames?: string[]
  logoDataUri?: string
  /** Who signs the sheet, for a layout with the Signature section on. */
  signer?: { name: string; dataUri?: string }
  template?: TemplateConfig
  torqvoiceLogoDataUri?: string
  portalUrl?: string
  telegramQrDataUri?: string
  telegramLabel?: string
  labels?: Record<string, string>
  /** The document's language, the one its labels are in; numbers are written its way. */
  locale?: string
  /** The car's condition this visit, for a layout with Vehicle Condition on. */
  conditionMap?: VisitConditionMap
  /**
   * The inspection linked to the job, for a layout with Defects or All
   * Results on: as it stands for a draft, as issued for an issued invoice.
   */
  inspectionResults?: InspectionResults | null
}

function fillTemplate(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((str, [key, val]) => str.replace(`{${key}}`, val), template)
}

/**
 * The layout the print follows: the saved one filled out with defaults, with
 * two legacy adjustments. Template-level logo toggles apply when no layout
 * was saved, and custom fields no section claims still print in the extras
 * panel rather than vanishing.
 */
function resolveLayout(input: InvoicePrintInput): InvoiceLayoutConfig {
  const saved = input.template?.layoutConfig
  const layout = saved ? mergeWithDefaults(saved) : getDefaultInvoiceLayout()

  let sections = layout.sections
  if (!saved) {
    sections = sections.map((section) =>
      section.id === 'header'
        ? {
            ...section,
            fields: section.fields?.map((field) =>
              field.id === 'logo'
                ? { ...field, visible: input.template?.showLogo !== false }
                : field.id === 'company_name'
                  ? { ...field, visible: input.template?.showCompanyName !== false }
                  : field
            ),
          }
        : section
    )
  }

  // The design answers for every invoice, the job for this one: a job that
  // asked for its condition map prints it, one that declined leaves it off,
  // whatever the design says.
  const onInvoice = input.conditionMap?.onInvoice
  if (onInvoice === true || onInvoice === false) {
    sections = sections.map((section) =>
      section.id === 'condition_map' ? { ...section, visible: onInvoice } : section
    )
  }

  return withUnassignedCustomFields({ ...layout, sections }, input.data.customFields)
}

/** The day the invoice is due, worded as the sheet prints it. Null when it has no due day. */
export function printedDueDate({
  data,
  invoiceSettings,
  locale,
}: Pick<InvoicePrintInput, 'data' | 'invoiceSettings' | 'locale'>): string | null {
  const dueDays = invoiceSettings?.dueDays || 0
  const invoiced = data.invoiceDate ?? data.startDateTime ?? data.serviceDate
  const due = data.invoiceDueDate
    ? new Date(data.invoiceDueDate)
    : dueDays > 0
      ? new Date(new Date(invoiced).getTime() + dueDays * 86400000)
      : null
  if (!due) return null
  return formatDateForPdf(
    due,
    invoiceSettings?.dateFormat || DEFAULT_DATE_FORMAT,
    invoiceSettings?.timezone || undefined,
    locale
  )
}

/**
 * What an invoice says, worded and formatted for a layout to place. Apart
 * from the look: the template is never asked, so the designer draws the same
 * content with whichever layout is on its canvas. The layout is asked where
 * it changes what there is to say (the totals beside a combined table, the
 * map's width, the inspection's results).
 */
export function invoiceDocumentData(
  input: InvoicePrintInput,
  layout: InvoiceLayoutConfig
): DocumentData {
  const { workshop, invoiceSettings, paymentSummary } = input
  // The fee under the work, and a fee of nothing left out.
  const data = { ...input.data, laborItems: documentLaborLines(input.data.laborItems) }
  const labels = input.labels ?? {}
  const L = (key: string, fallback: string) => labels[key] || fallback
  const nums = documentNumbers(input.locale)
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

  const invoiceNum = data.invoiceNumber || `INV-${data.id.slice(-8).toUpperCase()}`
  const df = invoiceSettings?.dateFormat || DEFAULT_DATE_FORMAT
  const tz = invoiceSettings?.timezone || undefined
  const effectiveInvoiceDate = data.invoiceDate ?? data.startDateTime ?? data.serviceDate
  const serviceDate = formatDateForPdf(effectiveInvoiceDate, df, tz, input.locale)
  const dueDate = printedDueDate(input)

  const balanceDue = balanceAfterPayments(displayTotal, paymentSummary?.totalPaid ?? 0)
  const isPaidInFull = paymentSummary ? balanceDue <= 0 : false

  const shopDisplayName = workshop?.name || data.shopName || 'Torqvoice'
  const customer = data.customer ?? data.vehicle?.customer
  const vehicleName = data.vehicle ? `${vehicleNameOf(data.vehicle)}` : ''
  const tech = data.technician?.name || data.techName

  // -------------------------------------------------------------------------
  // Fields: everything a panel can print, already formatted.
  // -------------------------------------------------------------------------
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
    vin: data.vehicle?.vin
      ? labels.vin
        ? fillTemplate(labels.vin, { vin: data.vehicle.vin })
        : `VIN: ${data.vehicle.vin}`
      : '',
    hsn_tsn: typeKeyLine(data.vehicle, labels.typeKey),
    // Empty for a vehicle without one, and for a workshop that has the field off.
    fleet_number: fleetNumberLine(data.vehicle, labels.fleetNumber),
    // One line per meter, in the workshop's order; empty without readings.
    meter_readings: (data.vehicle?.meterReadings ?? [])
      .map((meter) => meterLine(meter, nums.meter))
      .join('\n'),
    license_plate: data.vehicle?.licensePlate
      ? labels.plate
        ? fillTemplate(labels.plate, { plate: data.vehicle.licensePlate })
        : `Plate: ${data.vehicle.licensePlate}`
      : '',
    mileage: data.mileage
      ? `${
          labels.mileage
            ? fillTemplate(labels.mileage, { mileage: nums.distance(data.mileage) })
            : `Mileage: ${nums.distance(data.mileage)}`
        } ${invoiceSettings?.unitSystem === 'metric' ? L('km', 'km') : L('mi', 'mi')}`
      : '',
    service_title: data.title || '',
    // Counter sales (no vehicle) aren't a service; the default type is noise.
    service_type: data.vehicle
      ? labels.type
        ? fillTemplate(labels.type, { type: serviceTypeName(data.type, labels) })
        : `Type: ${serviceTypeName(data.type, labels)}`
      : '',
    tech_name: tech ? (labels.tech ? fillTemplate(labels.tech, { tech }) : `Tech: ${tech}`) : '',
    company_name: shopDisplayName,
    company_slogan: workshop?.slogan?.trim() || '',
    company_address: workshop?.address || '',
    company_phone: workshop?.phone
      ? labels.tel
        ? fillTemplate(labels.tel, { phone: workshop.phone })
        : `Tel: ${workshop.phone}`
      : '',
    company_email: workshop?.email || '',
    company_org_number:
      invoiceSettings?.showOrgNumber && invoiceSettings?.orgNumber
        ? labels.org
          ? fillTemplate(labels.org, { org: invoiceSettings.orgNumber })
          : `Org: ${invoiceSettings.orgNumber}`
        : '',
    // Only where a design switches the line on: it is opt-in in every section.
    company_vat_number: invoiceSettings?.vatNumber
      ? fillTemplate(labels.vat || 'VAT: {vat}', { vat: invoiceSettings.vatNumber })
      : '',
    bank_account: invoiceSettings?.bankAccount?.split(/\r?\n/).filter(Boolean).join(' · ') || '',
    footer_note: invoiceSettings?.footerNote || `${shopDisplayName} · ${serviceDate}`,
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

  // -------------------------------------------------------------------------
  // Tables. Labor first, then parts: a job reads as the work that was done
  // followed by what it took.
  // -------------------------------------------------------------------------
  const items: DocumentData['items'] = [
    ...data.laborItems.map((l, i) => ({
      n: String(i + 1),
      qty: nums.count(l.hours),
      unit: l.pricingType === 'service' || isShopFeeLine(l) ? L('unit', 'unit') : L('hrs', 'hrs'),
      desc: l.description,
      price: money(shown(l.rate, l.taxable !== false)),
      total: money(shown(l.total, l.taxable !== false)),
      group: LABOR_GROUP,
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
      group: partGroupKey(p.category),
    })),
  ]

  const parts: DocumentData['parts'] = data.partItems.map((p) => ({
    ref: p.partNumber || '-',
    desc: p.name,
    qty: nums.quantity(p.quantity, p.unit),
    price: money(shown(p.unitPrice, p.taxable !== false)),
    total: money(shown(p.total, p.taxable !== false)),
    group: partGroupKey(p.category),
  }))

  const lineGroups = lineGroupsFor({
    parts: data.partItems,
    labor: data.laborItems,
    labels,
    shown,
    money,
  })

  const labor: DocumentData['labor'] = data.laborItems.map((l) => {
    // A shop fee prints as one unit at its price, like a service line.
    const isService = l.pricingType === 'service' || isShopFeeLine(l)
    return {
      desc: l.description,
      qty: isService
        ? `${nums.count(l.hours)} ${L('unit', 'unit')}`
        : `${nums.count(l.hours)} ${L('hrs', 'hrs')}`,
      rate: isService
        ? money(shown(l.rate, l.taxable !== false))
        : labels.ratePerHour
          ? fillTemplate(labels.ratePerHour, { rate: money(shown(l.rate, l.taxable !== false)) })
          : `${money(shown(l.rate, l.taxable !== false))}/hr`,
      total: money(shown(l.total, l.taxable !== false)),
    }
  })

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

  // -------------------------------------------------------------------------
  // Totals: category subtotals when the combined table is off, then the same
  // ladder the old sheet printed — subtotal, discount, tax, total, payments.
  // -------------------------------------------------------------------------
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
          ? labels.discountPercent
            ? fillTemplate(labels.discountPercent, { percent: nums.count(data.discountValue ?? 0) })
            : `Discount (${nums.count(data.discountValue ?? 0)}%)`
          : L('discount', 'Discount'),
      value: money(-displayDiscount),
      kind: 'discount',
    })
  }
  const taxComponents = parseTaxComponents(data.taxComponents)
  totals.push(
    ...taxLines({
      taxRate,
      taxAmount: data.taxAmount,
      components: taxComponents,
      linesInclTax,
      labels,
      money,
      percent: nums.count,
      taxableAmount: figures.taxableAmount(data.subtotal, data.discountAmount ?? 0),
    })
  )
  totals.push({ label: L('total', 'Total'), value: money(displayTotal), kind: 'total' })
  // A cancelled invoice keeps its number and its lines, and says plainly
  // that nothing is owed on it: the payments and any refund are listed, and
  // in place of what is due, the word itself.
  const cancelled = data.status === 'cancelled'
  if (paymentSummary && paymentSummary.payments.length > 0) {
    // Money in reads as money in: what came in all told, under the total,
    // then each payment as the amount the customer paid, so Total less
    // Payments received is the Amount Due below. Money handed back is named
    // a refund and is the one figure with a minus.
    const methodName = (method: string) =>
      paymentMethodLabel(method, (m) => L(...PAYMENT_METHOD_LABELS[m]))
    totals.push({
      label: L('paymentsReceived', 'Payments Received'),
      value: money(paymentSummary.payments.reduce((sum, p) => sum + p.amount, 0)),
      kind: 'line',
    })
    for (const payment of paymentSummary.payments) {
      const refund = isRefund(payment.amount)
      const date = payment.paidAt
        ? formatDateForPdf(payment.paidAt, df, tz, input.locale)
        : payment.date
      const when = `${date} (${methodName(payment.method)})`
      totals.push({
        label: refund ? `${L('refund', 'Refund')} ${when}` : when,
        value: money(payment.amount),
        kind: refund ? 'refund' : 'payment',
      })
    }
    totals.push(
      cancelled
        ? { label: L('cancelledNotice', 'CANCELLED'), value: '', kind: 'due' }
        : isPaidInFull
          ? { label: L('paidInFull', 'PAID IN FULL'), value: '', kind: 'paid' }
          : { label: L('amountDue', 'Amount Due'), value: money(balanceDue), kind: 'due' }
    )
  } else if (cancelled) {
    totals.push({ label: L('cancelledNotice', 'CANCELLED'), value: '', kind: 'due' })
  } else if (isPaidInFull) {
    // Marked as paid by hand with no payment recorded: there is no money to
    // list, but the customer still reads that nothing is owed.
    totals.push({ label: L('paidInFull', 'PAID IN FULL'), value: '', kind: 'paid' })
  }

  // -------------------------------------------------------------------------
  // The rest of the sheet.
  // -------------------------------------------------------------------------
  const attachedDocuments = [
    ...(input.pdfAttachmentNames ?? []).map((name) =>
      labels.seeAppendedPages
        ? fillTemplate(labels.seeAppendedPages, { name })
        : `${name} (see appended pages)`
    ),
    ...(input.otherAttachmentNames ?? []),
  ]

  // The workshop's own words, from payment settings. An empty field prints
  // nothing at all: a due date is already its own line below, and terms
  // counted off it ("Net 14 Days") read as a rule nobody wrote.
  const paymentTermsText = invoiceSettings?.paymentTerms?.trim() || ''

  const payment: DocumentData['payment'] = []
  // Only where a design switches the lines on: both are opt-in in this block.
  if (shopDisplayName) {
    payment.push({
      id: 'company_name',
      label: L('companyNameLabel', 'Company'),
      value: shopDisplayName,
    })
  }
  if (workshop?.address) {
    payment.push({
      id: 'company_address',
      label: L('addressLabel', 'Address'),
      value: workshop.address,
    })
  }
  if (invoiceSettings?.bankAccount) {
    payment.push({
      id: 'bank_account',
      label: L('bankAccount', 'Bank Account'),
      value: invoiceSettings.bankAccount.split(/\r?\n/).filter(Boolean).join('\n'),
    })
  }
  // Opt-in, like the company lines above.
  payment.push({
    id: 'payment_reference',
    label: L('paymentReferenceLabel', 'Payment Reference'),
    value: invoiceNum,
  })
  if (invoiceSettings?.orgNumber) {
    payment.push({
      id: 'org_number',
      label: L('orgNumberLabel', 'Org. Number'),
      value: invoiceSettings.orgNumber,
    })
  }
  if (invoiceSettings?.vatNumber) {
    payment.push({
      id: 'vat_number',
      label: L('vatNumberLabel', 'VAT Number'),
      value: invoiceSettings.vatNumber,
    })
  }
  // A workshop registered for each of its taxes prints each registration:
  // Québec expects the GST and the QST numbers on the invoice, and a business
  // customer needs both to claim the tax back. They come from the job's own
  // snapshot, so a number changed later does not rewrite an issued invoice.
  for (const component of taxComponents ?? []) {
    if (!component.registrationNumber) continue
    payment.push({
      label: fillTemplate(L('taxRegistrationLabel', '{name} No.'), { name: component.name }),
      value: component.registrationNumber,
    })
  }
  if (paymentTermsText) {
    payment.push({
      id: 'payment_terms',
      label: L('paymentTermsLabel', 'Payment Terms'),
      value: paymentTermsText,
    })
  }
  if (dueDate) {
    payment.push({ id: 'due_date', label: L('dueDateLabel', 'Due Date'), value: dueDate })
  }

  return {
    fields,
    logoUrl: input.logoDataUri,
    labels,
    meta: {
      title: cancelled ? L('cancelledTitle', 'INVOICE (CANCELLED)') : L('title', 'INVOICE'),
      number: invoiceNum,
      customerNumber: customer?.customerNumber ?? undefined,
      date: serviceDate,
      due: dueDate ?? undefined,
      // For the title strip's Plate cell, which a design can switch on.
      plate: data.vehicle?.licensePlate || undefined,
    },
    items,
    parts,
    labor,
    lineGroups,
    findings,
    totals,
    notes: { html: data.invoiceNotes ?? undefined },
    attachedDocuments: attachedDocuments.length ? attachedDocuments : undefined,
    warranty: warrantyForPrint(data, {
      labels,
      locale: input.locale,
      unitSystem: invoiceSettings?.unitSystem,
      expires: data.warrantyExpiresAt
        ? formatDateForPdf(data.warrantyExpiresAt, df, tz, input.locale)
        : undefined,
    }),
    payment,
    conditionMap: visitConditionMapForPrint(input.conditionMap, doc.margin) ?? undefined,
    // The linked inspection's findings, through the certificate's own blocks.
    certificate: inspectionResultsForPrint(layout, input.inspectionResults, labels),
    // Both lists; the Equipment section picks one, where a design places it.
    equipment: equipmentForPrint(data.equipment, { dateFormat: df, locale: input.locale }),
    // Only where the design prints it; the Vehicle block places it.
    vehiclePhoto: data.vehiclePhoto,
    telegramQr: input.telegramQrDataUri
      ? {
          dataUri: input.telegramQrDataUri,
          label: input.telegramLabel || 'Chat with us on Telegram',
        }
      : undefined,
    branding: input.torqvoiceLogoDataUri ? { logoDataUri: input.torqvoiceLogoDataUri } : undefined,
    portalUrl: input.portalUrl,
    signature: {
      heading: L('signature', 'Signature'),
      name: input.signer?.name ?? '',
      nameCaption: L('signedBy', 'Signed by'),
      date: serviceDate,
      dateCaption: L('signatureDate', 'Date'),
      image: input.signer?.dataUri,
    },
    sectionLabels: {
      customer: L('billTo', 'Bill To'),
      vehicle: L('vehicle', 'Vehicle'),
      service: L('service', 'Service'),
      bank_account: L('paymentInformation', 'Payment Information'),
      general: L('customFieldsTitle', 'Additional Information'),
      findings: L('findings', 'Findings'),
      condition_map: L('conditionMapTitle', 'Vehicle condition'),
      defects: L('deficiencies', 'Deficiencies found'),
      results_table: L('allResults', 'All results'),
    },
  }
}

export function buildInvoicePrintSpec(input: InvoicePrintInput): DocumentSpec {
  const { template } = input
  const layout = resolveLayout(input)
  const doc = layout.document ?? {}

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
    // Until this organization saves a layout in the designer, the sheet keeps
    // the classic look the retired renderer printed. Framed never existed
    // before the designer, so choosing it opts into the new rendering.
    classic: !isDesignerLayout(input.template?.layoutConfig) && headerStyle !== 'framed',
  }

  return buildDocumentSpec(layout, theme, invoiceDocumentData(input, layout))
}
