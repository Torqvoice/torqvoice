import { documentNumbers } from '@/lib/document-numbers'
import { DEFAULT_DATE_FORMAT, formatDateForPdf } from '@/lib/format'
import {
  getDefaultLayout,
  mergeWithDefaults,
  type InvoiceLayoutConfig,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { BASE_FONT_SIZE } from '@/features/vehicles/Components/invoice-pdf/styles'
import type { TemplateConfig } from '@/features/vehicles/Components/invoice-pdf/types'
import {
  buildDocumentSpec,
  frameShadowWidth,
  mixColors,
  type DocumentData,
  type DocumentTheme,
} from '@/features/invoice-designer/Spec/buildSpec'
import type { DocumentSpec } from '@/features/invoice-designer/Spec/documentSpec'
import type {
  CertificateData,
  CertificateResultRow,
  CertificateResultSection,
} from '@/features/invoice-designer/Spec/certificateData'
import { type ConditionMapLabels, conditionMapForPrint } from '@/features/condition-map/Lib/print'
import type { ConditionMarkData } from '@/features/condition-map/Lib/marks'
import {
  CHECK_RESULT_COPY,
  CONDITION_TOKENS,
  TEST_RESULT_TOKENS,
  type Condition,
  type SeverityScale,
  countConditions,
  deriveTestResult,
  gradedConditionLabel,
  isDefect,
} from '../Lib/conditions'
import { defectsWorstFirst } from '../Lib/conversion'
import { typeKeyLine } from '@/features/vehicles/Lib/typeKey'
import { fleetNumberLine } from '@/features/vehicles/Lib/fleetNumber'
import { vehicleName } from '@/lib/vehicle-name'

/**
 * A completed inspection, expressed as the document the designer edits, the
 * way the invoice and the quote are. The certificate's own sections read
 * from `certificate`; the shared ones (letterhead, title strip, customer and
 * vehicle panels, notes, footer) read the same fields an invoice fills.
 */

export interface CertificatePrintItem {
  id: string
  name: string
  section: string
  sectionCode?: string | null
  code?: string | null
  condition: string
  notes: string | null
  sortOrder: number
  measuredValue?: number | null
  unit?: string | null
  textValue?: string | null
  inputType?: string | null
}

export interface CertificatePrintData {
  id: string
  status: string
  mileage: number | null
  notes: string | null
  createdAt: Date
  completedAt: Date | null
  severityScale: string | null
  country: string | null
  vehicleCategory: string | null
  nextTestDue: Date | null
  certificateNumber: string | null
  inspectorName: string | null
  testLocation: string | null
  template: { name: string; severityScale: string; country: string | null }
  technician?: { name: string } | null
  vehicle: {
    make: string
    model: string
    year: number
    vin: string | null
    licensePlate: string | null
    hsn?: string | null
    tsn?: string | null
    /** Null unless the workshop records a fleet / unit number (the caller gates it). */
    fleetNumber?: string | null
    mileage: number | null
    customer: {
      name: string
      email?: string | null
      phone?: string | null
      address?: string | null
      company?: string | null
    } | null
  }
  items: CertificatePrintItem[]
}

export interface CertificatePrintInput {
  data: CertificatePrintData
  workshop?: { name: string; address: string; phone: string; email: string; slogan?: string }
  labels?: Record<string, string>
  /** The document's language, the one its labels are in; numbers are written its way. */
  locale?: string
  logoDataUri?: string
  /** The inspector's saved signature, drawn on the signature line. */
  signatureDataUri?: string
  torqvoiceLogoDataUri?: string
  dateFormat?: string
  timezone?: string
  template?: TemplateConfig
  layoutConfig?: InvoiceLayoutConfig
  portalUrl?: string
  /** Photos on each check, keyed by check id, already sized for the page. */
  itemPhotos?: Record<string, { dataUri: string }[]>
  /** Photos on the inspection as a whole. */
  overviewPhotos?: { dataUri: string; caption: string | null }[]
  /** Names of the documents appended after the certificate. */
  attachedDocuments?: string[]
  /**
   * The vehicle's condition marks and the drawing they sit on, for a
   * checklist with a condition map check. The labels name the panels and
   * the kinds in the reader's language.
   */
  conditionMarks?: ConditionMarkData[]
  bodyType?: string | null
  conditionMapLabels?: ConditionMapLabels
}

function fillTemplate(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((str, [key, val]) => str.replace(`{${key}}`, val), template)
}

const RESULT_LABEL_KEY = {
  pass: 'resultPass',
  pass_minor: 'resultPassMinor',
  fail: 'resultFail',
  fail_dangerous: 'resultFailDangerous',
  incomplete: 'resultIncomplete',
} as const

const RESULT_DETAIL_KEY = {
  pass: 'resultDetailPass',
  pass_minor: 'resultDetailPassMinor',
  fail: 'resultDetailFail',
  fail_dangerous: 'resultDetailFailDangerous',
  incomplete: 'resultDetailIncomplete',
} as const

/** The basic scale's summary instead of a test verdict; see CHECK_RESULT_COPY. */
const CHECK_LABEL_KEY = {
  pass: 'checkPass',
  pass_minor: 'checkPassMinor',
  fail: 'checkFail',
  fail_dangerous: 'checkFailDangerous',
  incomplete: 'checkIncomplete',
} as const

const CHECK_DETAIL_KEY = {
  pass: 'checkDetailPass',
  pass_minor: 'checkDetailPassMinor',
  fail: 'checkDetailFail',
  fail_dangerous: 'checkDetailFailDangerous',
  incomplete: 'checkDetailIncomplete',
} as const

/** A plain note as the rich-text block expects it: paragraphs, nothing else. */
function notesHtml(notes: string | null): string | undefined {
  const text = notes?.trim()
  if (!text) return undefined
  const escapeText = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeText(paragraph).replace(/\n/g, '<br/>')}</p>`)
    .join('')
}

/**
 * What an inspection found, worded and coloured for the certificate's blocks:
 * the outcome, the defects worst first, and every graded check by section.
 * A check nobody has graded yet is left out of all three, so an inspection
 * still under way says what has been found so far and nothing about the
 * rest; the whole checklist rides along beside them for a design that asks
 * for the ungraded checks too.
 *
 * Apart from the certificate itself so a work order can print the results of
 * the inspection linked to its job through the same blocks.
 */
export function certificateDataFor(input: {
  items: CertificatePrintItem[]
  scale: SeverityScale
  country: string | null
  labels: Record<string, string>
  itemPhotos?: Record<string, { dataUri: string }[]>
  overviewPhotos?: { dataUri: string; caption: string | null }[]
}): CertificateData {
  const { scale, country, labels } = input
  const L = (key: string, fallback: string) => labels[key] || fallback

  // The grade as the certificate words it, with the national number where
  // the country has one: "2 — Major defect".
  const conditionText = (condition: string) => {
    const suffix = condition.replace(/(^|_)([a-z])/g, (_, __, c: string) => c.toUpperCase())
    return L(`${scale}${suffix}`, CONDITION_TOKENS[condition as Condition]?.label ?? condition)
  }
  const gradeOf = (condition: string) =>
    gradedConditionLabel(condition, scale, country, conditionText(condition))

  const graded = input.items
    .filter((item) => item.condition !== 'not_inspected')
    .sort((a, b) => a.sortOrder - b.sortOrder)
  const counts = countConditions(graded)
  const result = deriveTestResult(graded)
  const resultToken = TEST_RESULT_TOKENS[result]

  const summaryParts: string[] = []
  for (const [key, count] of [
    ['pass', counts.pass],
    ['attention', counts.attention],
    ['fail', counts.fail],
    ['dangerous', counts.dangerous],
    ['not_applicable', counts.notApplicable],
  ] as const) {
    if (count > 0) summaryParts.push(`${count} × ${conditionText(key)}`)
  }

  const itemPhotos = input.itemPhotos ?? {}
  const readingOf = (item: CertificatePrintItem): string | null => {
    if (item.measuredValue !== null && item.measuredValue !== undefined) {
      return `${item.measuredValue}${item.unit ? ` ${item.unit}` : ''}`
    }
    return item.textValue?.trim() || null
  }
  const noteOf = (item: CertificatePrintItem): string | null => {
    const reading = readingOf(item)
    const note = item.notes?.trim() || null
    return [reading, note].filter(Boolean).join(' · ') || null
  }

  const rowOf = (item: CertificatePrintItem): CertificateResultRow => ({
    code: item.code ?? null,
    name: item.name,
    // An ungraded check has no grade to print: the cell is left for a pen.
    grade: item.condition === 'not_inspected' ? '' : gradeOf(item.condition),
    notes: noteOf(item),
    kind:
      item.condition === 'not_inspected'
        ? 'not_inspected'
        : isDefect(item.condition)
          ? 'defect'
          : item.condition === 'not_applicable'
            ? 'not_applicable'
            : 'pass',
  })
  const bySection = (items: CertificatePrintItem[]): CertificateResultSection[] => {
    const order: string[] = []
    const groups: Record<string, CertificatePrintItem[]> = {}
    for (const item of items) {
      if (!groups[item.section]) {
        groups[item.section] = []
        order.push(item.section)
      }
      groups[item.section].push(item)
    }
    return order.map((name) => ({
      code: groups[name][0]?.sectionCode ?? null,
      name,
      rows: groups[name].map(rowOf),
    }))
  }

  return {
    result:
      scale === 'basic'
        ? {
            label: L(CHECK_LABEL_KEY[result], CHECK_RESULT_COPY[result].label),
            detail: L(CHECK_DETAIL_KEY[result], CHECK_RESULT_COPY[result].detail),
            color: resultToken.pdf,
          }
        : {
            label: L(RESULT_LABEL_KEY[result], resultToken.label),
            detail: L(RESULT_DETAIL_KEY[result], resultToken.detail),
            color: resultToken.pdf,
          },
    summary: summaryParts.join(' · '),
    defects: defectsWorstFirst(graded).map((item) => ({
      code: item.code ?? null,
      name: item.name,
      grade: gradeOf(item.condition),
      color: CONDITION_TOKENS[item.condition as Condition]?.pdf ?? resultToken.pdf,
      notes: noteOf(item),
      photos: (itemPhotos[item.id] ?? []).map((photo) => photo.dataUri),
    })),
    sections: bySection(graded),
    checklist: bySection([...input.items].sort((a, b) => a.sortOrder - b.sortOrder)),
    photos: input.overviewPhotos ?? [],
  }
}

/** What a certificate says, for a layout to place; see invoiceDocumentData. */
export function certificateDocumentData(
  input: CertificatePrintInput,
  layout: InvoiceLayoutConfig
): DocumentData {
  const { data, workshop } = input
  const labels = input.labels ?? {}
  const nums = documentNumbers(input.locale)
  const L = (key: string, fallback: string) => labels[key] || fallback
  const doc = layout.document ?? {}

  const df = input.dateFormat || DEFAULT_DATE_FORMAT
  const tz = input.timezone || undefined
  const testDate = formatDateForPdf(data.completedAt ?? data.createdAt, df, tz, input.locale)
  const nextDue = data.nextTestDue ? formatDateForPdf(data.nextTestDue, df, tz, input.locale) : null
  const shopName = workshop?.name || 'Torqvoice'
  const scale: SeverityScale =
    (data.severityScale ?? data.template.severityScale) === 'basic' ? 'basic' : 'eu'
  const country = data.country ?? data.template.country
  const inspector = data.inspectorName || data.technician?.name || ''
  const mileage = data.mileage ?? data.vehicle.mileage
  const placeOfTest = data.testLocation || workshop?.address

  const fields: Record<string, string> = {
    customer_name: data.vehicle.customer?.name || '',
    customer_company: data.vehicle.customer?.company || '',
    customer_address: data.vehicle.customer?.address || '',
    customer_email: data.vehicle.customer?.email || '',
    customer_phone: data.vehicle.customer?.phone || '',
    customer_tax_id: '',
    vehicle_name: `${vehicleName(data.vehicle)}`,
    vin: data.vehicle.vin ? fillTemplate(L('vin', 'VIN: {vin}'), { vin: data.vehicle.vin }) : '',
    hsn_tsn: typeKeyLine(data.vehicle, labels.typeKey),
    // Printed only where a design switches the field on (an opt-in field).
    fleet_number: fleetNumberLine(data.vehicle, labels.fleetNumber),
    license_plate: data.vehicle.licensePlate
      ? fillTemplate(L('plate', 'Plate: {plate}'), { plate: data.vehicle.licensePlate })
      : '',
    mileage:
      mileage !== null && mileage !== undefined
        ? fillTemplate(L('mileage', 'Mileage: {mileage}'), { mileage: nums.distance(mileage) })
        : '',
    // The facts of the test, each already worded as its own line.
    test_date: `${L('testDate', 'Date of test')}: ${testDate}`,
    // At the workshop unless the inspection says otherwise, as the card, the
    // customer's link and the built-in sheet have it.
    test_location: placeOfTest ? `${L('testLocation', 'Place of test')}: ${placeOfTest}` : '',
    inspector: inspector ? `${L('inspector', 'Inspector')}: ${inspector}` : '',
    certificate_number: data.certificateNumber
      ? `${L('certificateNumber', 'Certificate number')}: ${data.certificateNumber}`
      : '',
    vehicle_category: data.vehicleCategory
      ? `${L('vehicleCategory', 'Vehicle category')}: ${data.vehicleCategory}`
      : '',
    odometer:
      mileage !== null && mileage !== undefined
        ? fillTemplate(L('mileage', 'Mileage: {mileage}'), { mileage: nums.distance(mileage) })
        : '',
    next_test_due: nextDue ? `${L('nextTestDue', 'Next test due')}: ${nextDue}` : '',
    company_name: shopName,
    company_slogan: workshop?.slogan?.trim() || '',
    company_address: workshop?.address || '',
    company_phone: workshop?.phone
      ? fillTemplate(L('tel', 'Tel: {phone}'), { phone: workshop.phone })
      : '',
    company_email: workshop?.email || '',
    company_org_number: '',
    company_vat_number: '',
    bank_account: '',
    footer_note: fillTemplate(L('footerText', 'Vehicle Inspection — {shopName}'), { shopName }),
  }

  const certificate = certificateDataFor({
    items: data.items,
    scale,
    country,
    labels,
    itemPhotos: input.itemPhotos,
    overviewPhotos: input.overviewPhotos,
  })

  // The map: this inspection's own marks in colour and, when the design
  // asks, the ones still open from earlier visits in grey. Like the work
  // order, an inspection that marked nothing prints no map. A completed one
  // is a finished document: it shows the marks as they stood when it was
  // completed, so clearing a dent as repaired later does not change it.
  const mapSection = layout.sections.find((s) => s.id === 'condition_map')
  const mapItem = data.items.find((item) => item.inputType === 'condition_map')
  const conditionMap =
    input.conditionMarks && input.conditionMapLabels && mapItem
      ? conditionMapForPrint({
          bodyType: input.bodyType,
          marks: marksAsOf(input.conditionMarks, data.completedAt),
          // Every condition map check on the inspection is its own record of
          // the car, not only the first: an inspection with a check-in map
          // and a second one at hand-back prints both sets of marks.
          scope: { linkedInspectionId: data.id, openedAt: data.createdAt },
          requireOwn: true,
          includePrevious:
            mapSection?.fields?.find((f) => f.id === 'previous_marks')?.visible !== false,
          labels: input.conditionMapLabels,
          width: 515 - 2 * (doc.margin ?? 40) + 80,
        })
      : null

  return {
    fields,
    logoUrl: input.logoDataUri,
    labels,
    meta: {
      title: L('title', 'VEHICLE INSPECTION'),
      number: data.certificateNumber || data.id.slice(-8).toUpperCase(),
      date: testDate,
      due: nextDue ?? undefined,
    },
    items: [],
    parts: [],
    labor: [],
    findings: [],
    totals: [],
    notes: { html: notesHtml(data.notes) },
    attachedDocuments: (input.attachedDocuments ?? []).map((name) =>
      fillTemplate(L('seeAppendedPages', '{name} (see appended pages)'), { name })
    ),
    warranty: {},
    payment: [],
    branding: input.torqvoiceLogoDataUri ? { logoDataUri: input.torqvoiceLogoDataUri } : undefined,
    portalUrl: input.portalUrl,
    sectionLabels: {
      customer: L('customer', 'Customer'),
      vehicle: L('vehicle', 'Vehicle'),
      test_details: L('testDetails', 'Test details'),
      defects: L('deficiencies', 'Deficiencies found'),
      results_table: L('allResults', 'All results'),
      inspection_photos: L('photos', 'Photos'),
      condition_map: L('conditionMapTitle', 'Vehicle condition'),
    },
    certificate,
    conditionMap: conditionMap ?? undefined,
    signature: {
      heading: L('signature', 'Signature'),
      name: inspector,
      nameCaption: L('inspector', 'Inspector'),
      date: testDate,
      dateCaption: L('testDate', 'Date of test'),
      image: input.signatureDataUri,
    },
  }
}

export function buildCertificatePrintSpec(input: CertificatePrintInput): DocumentSpec {
  const { template } = input
  const layout = input.layoutConfig
    ? mergeWithDefaults({ ...input.layoutConfig, documentType: 'certificate' })
    : getDefaultLayout('certificate')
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
    // A certificate never printed through the classic renderer: a workshop
    // reaches this builder only once it has a designed layout.
    classic: false,
  }

  return buildDocumentSpec(layout, theme, certificateDocumentData(input, layout))
}

/**
 * The marks as they stood at a moment: none recorded after it, and any cleared
 * as repaired after it still open. Without a moment, as they are now.
 */
export function marksAsOf(
  marks: ConditionMarkData[],
  moment: Date | string | null | undefined
): ConditionMarkData[] {
  if (!moment) return marks
  const at = new Date(moment).getTime()
  return marks
    .filter((mark) => new Date(mark.recordedAt).getTime() <= at)
    .map((mark) =>
      mark.resolvedAt && new Date(mark.resolvedAt).getTime() > at
        ? { ...mark, resolvedAt: null }
        : mark
    )
}
