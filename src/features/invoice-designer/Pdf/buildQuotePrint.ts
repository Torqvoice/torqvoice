import { resolveCurrencyCode, resolveCurrencyFormat } from '@/lib/currencies'
import { meterLine } from '@/features/meters/Lib/meterValue'
import { DEFAULT_DATE_FORMAT, formatCurrency, formatDateForPdf } from '@/lib/format'
import { documentLaborLines, isShopFeeLine } from '@/features/settings/Lib/shopFee'
import { documentNumbers } from '@/lib/document-numbers'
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
import type { TemplateConfig } from '@/features/vehicles/Components/invoice-pdf/types'
import {
  buildDocumentSpec,
  frameShadowWidth,
  mixColors,
  type DocumentData,
  type VehiclePhotoPrint,
  type DocumentTheme,
  type TotalLine,
} from '../Spec/buildSpec'
import type { DocumentSpec } from '../Spec/documentSpec'
import { warrantyForPrint } from './warrantyPrint'
import { equipmentForPrint } from './equipmentPrint'
import type { PrintableEquipmentLists } from '@/features/equipment/Lib/equipmentPrint'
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
import { vehicleName } from '@/lib/vehicle-name'

/**
 * A quote, expressed as the document the designer edits, the same way the
 * invoice is. Quotes carry a validity date instead of a due date, lines the
 * customer opted out of, and no payment records.
 */

export interface QuotePrintData {
  quoteNumber: string | null
  title: string
  description: string | null
  validUntil: Date | null
  createdAt: Date
  subtotal: number
  taxRate: number
  taxAmount: number
  taxInclusive?: boolean
  /** The stored split, when the quote has one; see src/lib/tax-components.ts. */
  taxComponents?: unknown
  discountType: string | null
  discountValue: number
  discountAmount: number
  totalAmount: number
  /** The workshop's own note. Never printed: the sheet's note is `description`. */
  notes?: string | null
  /** The customer's reference / PO, already null for a workshop that has the field off. */
  customerReference?: string | null
  /** The warranty the customer is offered; see src/lib/warranty.ts. */
  warrantyStatus?: string | null
  warrantyMonths?: number | null
  warrantyMileage?: number | null
  warrantyNotes?: string | null
  partItems: {
    partNumber: string | null
    name: string
    quantity: number
    unit?: string | null
    /** For a layout that groups the lines by category. */
    category?: string | null
    unitPrice: number
    total: number
    excluded?: boolean
    /** False when the quote's tax is not charged on the line. */
    taxable?: boolean | null
  }[]
  laborItems: {
    description: string
    hours: number
    rate: number
    total: number
    pricingType?: string
    excluded?: boolean
    /** False when the quote's tax is not charged on the line. */
    taxable?: boolean | null
  }[]
  customer: {
    name: string
    email: string | null
    phone: string | null
    address: string | null
    company: string | null
    taxId?: string | null
  } | null
  vehicle: {
    make: string
    model: string
    year: number
    vin: string | null
    licensePlate: string | null
    hsn?: string | null
    tsn?: string | null
    fleetNumber?: string | null
    /**
     * The vehicle's meters besides the odometer as this document prints them,
     * unformatted: the job's readings on an invoice or work order, the
     * vehicle's current ones on a quote. Empty while meters are off.
     */
    meterReadings?: { name: string; unit: string; value: number }[]
  } | null
  /**
   * What is fitted to the vehicle, unformatted: the items the quote works on
   * and everything on the vehicle now. Absent or empty while equipment is off.
   */
  equipment?: PrintableEquipmentLists
  /**
   * The vehicle's photo, prepared on the server as data URIs for the style
   * the design prints it in. Absent when the design does not print it.
   */
  vehiclePhoto?: VehiclePhotoPrint
}

/**
 * The workshop's numbers and account, for a quote whose design prints the
 * payment details block: the supplier block of the bank transfer
 * arrangement names who the quote is from, the way the invoice will.
 */
export interface QuoteSupplier {
  orgNumber?: string
  vatNumber?: string
  bankAccount?: string
}

/** The supplier details a quote prints, from the workshop's settings. */
export function quoteSupplierFrom(settingsMap: Record<string, string>): QuoteSupplier {
  return {
    orgNumber: settingsMap['invoice.orgNumber']?.trim() || undefined,
    vatNumber: settingsMap['einvoice.vatNumber']?.trim() || undefined,
    bankAccount: settingsMap['invoice.bankAccount']?.trim() || undefined,
  }
}

export interface QuotePrintInput {
  data: QuotePrintData
  workshop?: { name: string; address: string; phone: string; email: string; slogan?: string }
  /** For the payment details block, where a design prints it. */
  supplier?: QuoteSupplier
  currencyCode?: string
  currencyFormat?: 'symbol' | 'code'
  logoDataUri?: string
  /** Who signs the sheet, for a layout with the Signature section on. */
  signer?: { name: string; dataUri?: string }
  torqvoiceLogoDataUri?: string
  dateFormat?: string
  timezone?: string
  /** The workshop's units, for the warranty's distance limit. */
  unitSystem?: string
  template?: TemplateConfig
  portalUrl?: string
  pdfAttachmentNames?: string[]
  otherAttachmentNames?: string[]
  customFields?: Array<{ fieldId: string; label: string; value: string; fieldType: string }>
  /**
   * The vehicle's and the customer's own custom fields. They print only where
   * a design places one, and are never added to the extras panel on their own.
   */
  recordCustomFields?: Array<{ fieldId: string; label: string; value: string; fieldType: string }>
  labels?: Record<string, string>
  /** The document's language, the one its labels are in; numbers are written its way. */
  locale?: string
  layoutConfig?: InvoiceLayoutConfig
  /** Print each line with tax included, and say how much of the subtotal is tax. */
  lineItemsInclTax?: boolean
  /** The car's condition as the inspection the quote came from found it. */
  conditionMap?: VisitConditionMap
  /**
   * The inspection the quote was raised from, for a layout with Defects or
   * All Results on. Read as it stands at every print, like the condition map.
   */
  inspectionResults?: InspectionResults | null
}

function fillTemplate(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((str, [key, val]) => str.replace(`{${key}}`, val), template)
}

/**
 * The payment details block on a quote: who the quote is from and the
 * numbers that name them, with the account for a design that asks for it.
 * Read only by a design whose payment block is the supplier block, so every
 * other quote design prints exactly what it printed before.
 */
function quotePayment(
  input: QuotePrintInput,
  shopName: string,
  L: (key: string, fallback: string) => string
): DocumentData['payment'] {
  const supplier = input.supplier ?? {}
  const payment: DocumentData['payment'] = []
  if (shopName)
    payment.push({ id: 'company_name', label: L('companyNameLabel', 'Company'), value: shopName })
  if (input.workshop?.address) {
    payment.push({
      id: 'company_address',
      label: L('addressLabel', 'Address'),
      value: input.workshop.address,
    })
  }
  if (supplier.bankAccount) {
    payment.push({
      id: 'bank_account',
      label: L('bankAccount', 'Bank Account'),
      value: supplier.bankAccount.split(/\r?\n/).filter(Boolean).join('\n'),
    })
  }
  // The quote number, for a quote design that asks the customer to pay a
  // deposit against it.
  if (input.data.quoteNumber) {
    payment.push({
      id: 'payment_reference',
      label: L('paymentReferenceLabel', 'Payment Reference'),
      value: input.data.quoteNumber,
    })
  }
  if (supplier.orgNumber) {
    payment.push({
      id: 'org_number',
      label: L('orgNumberLabel', 'Org. Number'),
      value: supplier.orgNumber,
    })
  }
  if (supplier.vatNumber) {
    payment.push({
      id: 'vat_number',
      label: L('vatNumberLabel', 'VAT Number'),
      value: supplier.vatNumber,
    })
  }
  return payment
}

/** What a quote says, for a layout to place; see invoiceDocumentData. */
export function quoteDocumentData(
  input: QuotePrintInput,
  layout: InvoiceLayoutConfig
): DocumentData {
  const { workshop } = input
  // The fee under the work, and a fee of nothing left out.
  const data = { ...input.data, laborItems: documentLaborLines(input.data.laborItems) }
  const labels = input.labels ?? {}
  const nums = documentNumbers(input.locale)
  const L = (key: string, fallback: string) => labels[key] || fallback

  const doc = layout.document ?? {}
  const cc = resolveCurrencyCode(input.currencyCode)
  const cf: 'symbol' | 'code' = resolveCurrencyFormat(input.currencyFormat)
  const money = (value: number) => formatCurrency(value, cc, cf)
  const taxRate = data.taxRate
  const taxInclusive = data.taxInclusive ?? false
  // The same choice the invoice offers: lines with tax in them, the subtotal
  // following, and the tax row saying how much of it is tax. Either way a
  // line left out of the tax prints as entered; see printFigures.
  const linesInclTax = input.lineItemsInclTax === true && taxRate > 0
  const figures = printFigures({
    taxRate,
    taxInclusive,
    linesInclTax,
    parts: data.partItems,
    labor: data.laborItems,
  })
  const shown = figures.shown

  const df = input.dateFormat || DEFAULT_DATE_FORMAT
  const tz = input.timezone || undefined
  const createdDate = formatDateForPdf(data.createdAt, df, tz, input.locale)
  const validDate = data.validUntil ? formatDateForPdf(data.validUntil, df, tz, input.locale) : null
  const quoteNum = data.quoteNumber || 'QUOTE'
  const shopName = workshop?.name || 'Torqvoice'

  const fields: Record<string, string> = {
    customer_name: data.customer?.name || '',
    customer_company: data.customer?.company || '',
    customer_address: data.customer?.address || '',
    customer_email: data.customer?.email || '',
    customer_phone: data.customer?.phone || '',
    customer_tax_id: data.customer?.taxId
      ? `${L('customerTaxId', 'Tax ID')}: ${data.customer.taxId}`
      : '',
    // Empty for a quote without one, and for a workshop that has the field
    // off: the value is taken away before it reaches here.
    customer_reference: data.customerReference
      ? `${L('customerReference', 'Your reference / PO')}: ${data.customerReference}`
      : '',
    vehicle_name: data.vehicle ? `${vehicleName(data.vehicle)}` : '',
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
    service_title: data.title || '',
    company_name: shopName,
    company_slogan: workshop?.slogan?.trim() || '',
    company_address: workshop?.address || '',
    company_phone: workshop?.phone
      ? labels.tel
        ? fillTemplate(labels.tel, { phone: workshop.phone })
        : `Tel: ${workshop.phone}`
      : '',
    company_email: workshop?.email || '',
    // The org number never printed on quote letterheads.
    company_org_number: '',
    company_vat_number: '',
    bank_account: '',
    // Without a date it says nothing about how long the quote holds: the
    // workshop never promised one, and the customer can accept it any day.
    footer_note: [
      validDate &&
        (labels.validityFooterUntil
          ? fillTemplate(labels.validityFooterUntil, { date: validDate })
          : `This quote is valid until ${validDate}`),
      shopName,
    ]
      .filter(Boolean)
      .join(' · '),
  }
  for (const cfEntry of [...(input.customFields ?? []), ...(input.recordCustomFields ?? [])]) {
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
      excluded: l.excluded,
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
      excluded: p.excluded,
      group: partGroupKey(p.category),
    })),
  ]

  const parts: DocumentData['parts'] = data.partItems.map((p) => ({
    ref: p.partNumber || '-',
    desc: p.name,
    qty: nums.quantity(p.quantity, p.unit),
    price: money(shown(p.unitPrice, p.taxable !== false)),
    total: money(shown(p.total, p.taxable !== false)),
    excluded: p.excluded,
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
      excluded: l.excluded,
    }
  })

  // Totals from the lines the customer kept; excluded ones do not count.
  const subtotal = figures.laborTotal + figures.partsTotal
  const discount = discountAmountFor(subtotal, data.discountType, data.discountValue)
  const { taxAmount, totalAmount, components } = calculateTotals({
    subtotal,
    discountAmount: discount,
    taxRate,
    taxInclusive,
    // Each tax of a split is charged and rounded on its own, so the total is
    // the one saved on the quote and the sum of the lines above it.
    components: parseTaxComponents(data.taxComponents),
    taxableSubtotal: figures.taxableSubtotal,
  })

  const itemsTableVisible = layout.sections.some((s) => s.id === 'items_table' && s.visible)
  const totals: TotalLine[] = []
  if (!itemsTableVisible && data.laborItems.length > 0) {
    totals.push({ label: L('labor', 'Labor'), value: money(figures.laborShown), kind: 'line' })
  }
  if (!itemsTableVisible && data.partItems.length > 0) {
    totals.push({ label: L('parts', 'Parts'), value: money(figures.partsShown), kind: 'line' })
  }
  const displaySubtotal = figures.subtotalShown(subtotal)
  const displayDiscount = figures.discountShown(discount, subtotal)
  if (displaySubtotal > 0) {
    totals.push({
      label: linesInclTax
        ? L('subtotalInclTax', 'Subtotal (incl. tax)')
        : L('subtotal', 'Subtotal'),
      value: money(displaySubtotal),
      kind: 'line',
    })
  }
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
  totals.push(
    ...taxLines({
      taxRate,
      taxAmount,
      components,
      linesInclTax,
      labels,
      money,
      percent: nums.count,
      taxableAmount: figures.taxableAmount(subtotal, discount),
    })
  )
  totals.push({ label: L('total', 'Total'), value: money(totalAmount), kind: 'total' })

  const attachedDocuments = [
    ...(input.otherAttachmentNames ?? []),
    ...(input.pdfAttachmentNames ?? []).map((name) =>
      labels.attached ? fillTemplate(labels.attached, { name }) : `${name} (attached)`
    ),
  ]

  return {
    fields,
    logoUrl: input.logoDataUri,
    labels: {
      ...labels,
      // The title block prints the quote's own words for its cells.
      invoiceNumberLabel: labels.quoteNumberLabel || labels.invoiceNumberLabel || 'Quote No.',
      dueDateLabel: labels.validUntilLabel || labels.dueDateLabel || 'Valid Until',
    },
    meta: {
      title: L('title', 'QUOTE'),
      number: quoteNum,
      date: createdDate,
      due: validDate ?? undefined,
      // For the title strip's Plate cell, which a design can switch on.
      plate: data.vehicle?.licensePlate || undefined,
    },
    items,
    parts,
    labor,
    lineGroups,
    findings: [],
    totals,
    notes: { html: data.description ?? undefined },
    attachedDocuments: attachedDocuments.length ? attachedDocuments : undefined,
    warranty: warrantyForPrint(data, {
      labels,
      locale: input.locale,
      unitSystem: input.unitSystem,
    }),
    // Only the supplier block reads these: a quote design that already had
    // the payment panel on printed it empty, and keeps doing so.
    payment: layout.sections.some(
      (s) => s.id === 'bank_account' && s.visible && s.variant === 'supplier'
    )
      ? quotePayment(input, shopName, L)
      : [],
    conditionMap: visitConditionMapForPrint(input.conditionMap, doc.margin) ?? undefined,
    // What the inspection found, through the certificate's own blocks.
    certificate: inspectionResultsForPrint(layout, input.inspectionResults, labels),
    // Both lists; the Equipment section picks one, where a design places it.
    equipment: equipmentForPrint(data.equipment, { dateFormat: df, locale: input.locale }),
    // Only where the design prints it; the Vehicle block places it.
    vehiclePhoto: data.vehiclePhoto,
    branding: input.torqvoiceLogoDataUri ? { logoDataUri: input.torqvoiceLogoDataUri } : undefined,
    portalUrl: input.portalUrl,
    signature: {
      heading: L('signature', 'Signature'),
      name: input.signer?.name ?? '',
      nameCaption: L('signedBy', 'Signed by'),
      date: createdDate,
      dateCaption: L('signatureDate', 'Date'),
      image: input.signer?.dataUri,
    },
    sectionLabels: {
      customer: L('to', 'To'),
      vehicle: L('vehicle', 'Vehicle'),
      service: L('quoteDetails', 'Quote Details'),
      bank_account: L('paymentInformation', 'Payment Information'),
      general: L('customFieldsTitle', 'Additional Information'),
      findings: L('findings', 'Findings'),
      condition_map: L('conditionMapTitle', 'Vehicle condition'),
      defects: L('deficiencies', 'Deficiencies found'),
      results_table: L('allResults', 'All results'),
    },
  }
}

export function buildQuotePrintSpec(input: QuotePrintInput): DocumentSpec {
  const { template } = input
  const saved = input.layoutConfig
  // Custom fields no section claims still print in the extras panel.
  const layout = withUnassignedCustomFields(
    saved ? mergeWithDefaults(saved) : getDefaultInvoiceLayout(),
    input.customFields
  )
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
    classic: !isDesignerLayout(input.layoutConfig) && headerStyle !== 'framed',
  }

  return buildDocumentSpec(layout, theme, quoteDocumentData(input, layout))
}
