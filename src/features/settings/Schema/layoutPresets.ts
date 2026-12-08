import {
  type InvoiceDocumentStyle,
  type InvoiceLayoutConfig,
  type InvoiceSectionStyle,
  type LayoutDocumentType,
  BUILTIN_CUSTOMER_FIELDS,
  fieldShownUnasked,
  BUILTIN_FOOTER_FIELDS,
  BUILTIN_HEADER_FIELDS,
  BUILTIN_JOB_DETAILS_FIELDS,
  BUILTIN_VEHICLE_FIELDS,
  WORK_ORDER_DOCUMENT_STYLE,
  WORK_ORDER_TEMPLATE_DEFAULTS,
  getDefaultLayout,
  sectionsFor,
} from './invoiceLayoutSchema'

/**
 * A starting arrangement for the layout editor.
 *
 * Deliberately separate from the template presets on the Templates page: those
 * choose colors, fonts and a header style, and only carry an arrangement as a
 * consequence. These choose nothing but where things sit, so a workshop can
 * rearrange its invoice without also restyling it.
 */
/** The look a template carries, alongside the arrangement. */
export interface PresetTemplate {
  primaryColor: string
  headerStyle: string
  fontFamily: string
  frameSide?: 'left' | 'right'
  backgroundColor?: string
  textColor?: string
}

export interface LayoutPreset {
  id: string
  /** The document this arranges. Absent means an invoice or a quote. */
  documentType?: LayoutDocumentType
  /**
   * Colors, header style and typeface.
   *
   * A template that only rearranged sections looked identical to every other
   * one, because the things a person actually sees — the band, the rail, the
   * color — were saved somewhere else and never touched.
   */
  template: PresetTemplate
  /** Whole-sheet appearance this template sets. */
  document?: InvoiceDocumentStyle
  /** Sections in print order. Anything left out is hidden. */
  order: string[]
  /** Which half of a two-column row a section sits in. */
  columns?: Record<string, 'left' | 'right'>
  /** Sections printed without their panel. */
  plain?: string[]
  /** Visible header fields. Omitted leaves whatever the layout already has. */
  headerFields?: string[]
  /** Visible footer fields. Omitted leaves whatever the layout already has. */
  footerFields?: string[]
  /** Visible fields of any other section, by section id; the rest switch off. */
  fields?: Record<string, string[]>
  /** Appearance a section starts with: alignment, width, padding, colours. */
  styles?: Record<string, InvoiceSectionStyle>
  /** Sections whose own heading is left off. */
  unheaded?: string[]
  /** A section's named look, such as the payment panel's. */
  variants?: Record<string, string>
  /**
   * Visible fields of a section in the order they print, by section id; the
   * rest switch off and follow. For a section whose lines a reader runs down
   * in a set order, where `fields` keeps the built-in order.
   */
  orderedFields?: Record<string, string[]>
}

// Derived, not written out: a field added to either list is then carried by
// the presets that show everything, rather than quietly missing from them.
// Every line a starting point can show; the opt-in ones wait for a design.
const ALL_HEADER_FIELDS = BUILTIN_HEADER_FIELDS.map((f) => f.id as string).filter((id) =>
  fieldShownUnasked('header', id)
)
const ALL_FOOTER_FIELDS = BUILTIN_FOOTER_FIELDS.map((f) => f.id as string).filter((id) =>
  fieldShownUnasked('footer', id)
)

export const layoutPresets: LayoutPreset[] = [
  {
    // What every invoice has printed as until now.
    id: 'classic',
    template: { primaryColor: '#d97706', headerStyle: 'standard', fontFamily: 'Helvetica' },
    order: [
      'header',
      'slogan',
      'customer',
      'vehicle',
      'service',
      'parts_table',
      'labor_table',
      'findings',
      'totals',
      'notes',
      'attached_documents',
      'warranty',
      'bank_account',
      'footer',
    ],
    columns: { customer: 'left', vehicle: 'left', service: 'right' },
    headerFields: ALL_HEADER_FIELDS,
    footerFields: ['footer_note'],
  },
  {
    // Printed stationery: the shop at the top, the ways to reach it along the
    // bottom, and the title down below the addresses where a letter puts it.
    id: 'letterhead',
    template: {
      primaryColor: '#ee7623',
      headerStyle: 'framed',
      frameSide: 'left',
      fontFamily: 'Helvetica',
    },
    order: [
      'header',
      'slogan',
      'customer',
      'vehicle',
      'service',
      'document_title',
      'parts_table',
      'labor_table',
      'findings',
      'totals',
      'notes',
      'attached_documents',
      'warranty',
      'bank_account',
      'footer',
    ],
    columns: { customer: 'left', vehicle: 'right', service: 'right' },
    headerFields: ['logo', 'company_name'],
    footerFields: [
      'company_name',
      'company_address',
      'company_phone',
      'company_email',
      'bank_account',
      'company_org_number',
    ],
  },
  {
    // Everything on one page: no panels, one list, nothing optional.
    id: 'compact',
    template: { primaryColor: '#475569', headerStyle: 'compact', fontFamily: 'Helvetica' },
    document: { fontSize: 9, rowPadding: 2, margin: 30, stripes: false },
    order: [
      'header',
      'slogan',
      'customer',
      'vehicle',
      'service',
      'parts_table',
      'labor_table',
      'totals',
      'notes',
      'attached_documents',
      'footer',
    ],
    columns: { customer: 'left', vehicle: 'right', service: 'right' },
    // Every panel prints bare, including the ones switched on later: compact
    // means no boxes anywhere.
    plain: [
      'customer',
      'vehicle',
      'service',
      'general',
      'notes',
      'attached_documents',
      'warranty',
      'telegram_qr',
    ],
    headerFields: ALL_HEADER_FIELDS,
    footerFields: ['footer_note'],
  },
  {
    // Type, rules and whitespace only: no panels, no bands, no banding. The
    // stripped sheet, at reading size rather than compact's density.
    id: 'minimal',
    template: { primaryColor: '#111827', headerStyle: 'compact', fontFamily: 'Helvetica' },
    document: { stripes: false, margin: 48 },
    order: [
      'header',
      'slogan',
      'customer',
      'vehicle',
      'service',
      'parts_table',
      'labor_table',
      'totals',
      'notes',
      'attached_documents',
      'warranty',
      'footer',
    ],
    columns: { customer: 'left', vehicle: 'right', service: 'right' },
    plain: [
      'customer',
      'vehicle',
      'service',
      'general',
      'notes',
      'attached_documents',
      'warranty',
      'telegram_qr',
    ],
    headerFields: ALL_HEADER_FIELDS,
    footerFields: ['footer_note'],
  },
  {
    // One numbered list instead of a parts table above a labor table, for a
    // workshop that quotes and bills a job as a sequence of positions.
    id: 'itemized',
    template: {
      primaryColor: '#ea580c',
      headerStyle: 'modern',
      fontFamily: 'Helvetica',
    },
    order: [
      'header',
      'slogan',
      'customer',
      'vehicle',
      'service',
      'items_table',
      'findings',
      'totals',
      'notes',
      'attached_documents',
      'warranty',
      'bank_account',
      'footer',
    ],
    columns: { customer: 'left', vehicle: 'right', service: 'right' },
    headerFields: ALL_HEADER_FIELDS,
    footerFields: ALL_FOOTER_FIELDS,
  },
  {
    // The long version: title up top, the vehicle standing on its own, both
    // tables kept apart, and every optional block shown.
    id: 'detailed',
    template: {
      primaryColor: '#2563eb',
      headerStyle: 'modern',
      fontFamily: 'Times-Roman',
    },
    document: { accentColor: '#1e3a8a' },
    order: [
      'header',
      'slogan',
      'document_title',
      'customer',
      'service',
      'vehicle',
      'parts_table',
      'labor_table',
      'findings',
      'totals',
      'notes',
      'attached_documents',
      'warranty',
      'bank_account',
      'footer',
    ],
    columns: { customer: 'left', service: 'left', vehicle: 'right' },
    headerFields: ALL_HEADER_FIELDS,
    footerFields: ALL_FOOTER_FIELDS,
  },
  {
    // For paying by bank transfer: who is paid, the company's numbers and the
    // account set out in aligned rows beside the customer, at the top where a
    // reader looks first. Nothing boxed, and nothing printed twice: the mark
    // up top, the ways to reach the shop along the bottom.
    id: 'supplier',
    template: { primaryColor: '#1f3a4d', headerStyle: 'standard', fontFamily: 'Open Sans' },
    document: { fontSize: 8, rowPadding: 2, margin: 32, accentColor: '#1f3a4d' },
    order: [
      'header',
      'document_title',
      'bank_account',
      'customer',
      'vehicle',
      'parts_table',
      'labor_table',
      'findings',
      'totals',
      'notes',
      'attached_documents',
      'warranty',
      'footer',
    ],
    columns: { bank_account: 'left', customer: 'right' },
    plain: [
      'customer',
      'vehicle',
      'service',
      'general',
      'notes',
      'attached_documents',
      'warranty',
      'telegram_qr',
    ],
    variants: { bank_account: 'supplier', vehicle: 'line' },
    unheaded: ['vehicle'],
    // The addresses start at the sheet's left edge, and the tables sit close.
    styles: {
      // The mark on the left, the title and its numbers under it without a
      // frame, light column heads and the sums hung on the right: the same
      // sheet in the designer as on paper.
      header: { align: 'left' },
      document_title: { borderColor: '#ffffff' },
      totals: { width: 250 },
      customer: { padding: 0 },
      // The vehicle as a light band across the sheet, with its own inset.
      vehicle: { padding: 8, backgroundColor: '#eef2f6' },
      parts_table: { dense: true, backgroundColor: '#eef2f6', textColor: '#1f2937' },
      labor_table: { dense: true, backgroundColor: '#eef2f6', textColor: '#1f2937' },
    },
    orderedFields: {
      // A business customer's company leads, with its number, then the
      // address: what a bill to another company has to carry.
      customer: [
        'customer_company',
        'customer_name',
        'customer_tax_id',
        'customer_address',
        'customer_reference',
      ],
      vehicle: ['vehicle_name', 'license_plate', 'vin', 'fleet_number', 'meter_readings'],
      bank_account: [
        'company_name',
        'org_number',
        'vat_number',
        'company_address',
        'bank_account',
        'payment_reference',
      ],
    },
    fields: { document_title: ['title', 'invoice_number', 'date', 'due_date'] },
    headerFields: ['logo'],
    footerFields: ['company_email', 'company_phone'],
  },
]

/**
 * Starting points for a certificate: the sheet a completed inspection prints.
 * Apart from the letterhead and the footer, nothing here is shared with an
 * invoice, so these are kept out of `layoutPresets`, which the invoice tests
 * walk for invoice invariants.
 */
export const certificatePresets: LayoutPreset[] = [
  {
    // The everyday certificate: the verdict under the title, the car and the
    // test beside each other, what was wrong with a note and a photo, and
    // the failed checks by section after it.
    id: 'certificate-standard',
    documentType: 'certificate',
    template: { primaryColor: '#d97706', headerStyle: 'standard', fontFamily: 'Helvetica' },
    order: [
      'header',
      'document_title',
      'result',
      'customer',
      'vehicle',
      'test_details',
      'defects',
      'condition_map',
      'results_table',
      'inspection_photos',
      'notes',
      'attached_documents',
      'signature',
      'footer',
    ],
    columns: { customer: 'left', vehicle: 'left', test_details: 'right' },
    headerFields: ALL_HEADER_FIELDS,
    footerFields: ['footer_note', 'portal_link'],
  },
  {
    // A regulator's form: no band, no panels, a serif, the verdict as a plain
    // line, every check with its grade and note section by section, no
    // photographs on the defects, and a line for the inspector to sign.
    id: 'certificate-regulator',
    documentType: 'certificate',
    template: {
      primaryColor: '#111827',
      headerStyle: 'compact',
      fontFamily: 'Times-Roman',
      textColor: '#111827',
    },
    document: { accentColor: '#111827', stripes: false, rowPadding: 3, fontSize: 9 },
    order: [
      'header',
      'document_title',
      'customer',
      'vehicle',
      'test_details',
      'result',
      'results_table',
      'defects',
      'condition_map',
      'inspection_photos',
      'notes',
      'signature',
      'attached_documents',
      'footer',
    ],
    columns: { customer: 'left', vehicle: 'left', test_details: 'right' },
    plain: ['customer', 'vehicle', 'test_details', 'result', 'notes', 'attached_documents'],
    fields: {
      defects: ['defect_notes', 'no_defects_note'],
      results_table: ['passed_checks', 'not_applicable_checks', 'check_notes', 'combined_table'],
      result: ['result_detail'],
    },
    styles: {
      result: { borderWidth: 0, padding: 0 },
      results_table: { borderWidth: 0.5, outerBorder: true },
    },
    headerFields: ALL_HEADER_FIELDS,
    footerFields: ALL_FOOTER_FIELDS,
  },
  {
    // For the customer: a banded sheet with the verdict centred and large,
    // every defect with its photograph, the walk-round photographs, and one
    // short table of the checks that were not OK.
    id: 'certificate-customer',
    documentType: 'certificate',
    template: { primaryColor: '#2563eb', headerStyle: 'modern', fontFamily: 'Open Sans' },
    document: { accentColor: '#1e3a8a', margin: 36 },
    order: [
      'header',
      'result',
      'document_title',
      'customer',
      'vehicle',
      'test_details',
      'defects',
      'condition_map',
      'inspection_photos',
      'results_table',
      'notes',
      'attached_documents',
      'signature',
      'footer',
    ],
    columns: { customer: 'left', vehicle: 'right', test_details: 'right' },
    fields: { results_table: ['combined_table'] },
    styles: { result: { align: 'center', padding: 16, fontSize: 11 } },
    headerFields: ALL_HEADER_FIELDS,
    footerFields: ['footer_note', 'portal_link'],
  },
  {
    // A fleet's sheet: as much as fits on one page. Small type, the verdict
    // hung narrow on the right of the title strip, the full results without
    // a notes column, nothing else.
    id: 'certificate-compact',
    documentType: 'certificate',
    template: { primaryColor: '#334155', headerStyle: 'compact', fontFamily: 'Helvetica' },
    document: { accentColor: '#334155', fontSize: 8, rowPadding: 2, margin: 28 },
    order: [
      'header',
      'document_title',
      'result',
      'vehicle',
      'test_details',
      'results_table',
      'condition_map',
      'inspection_photos',
      'signature',
      'footer',
    ],
    columns: { vehicle: 'left', test_details: 'right', result: 'right' },
    plain: ['vehicle', 'test_details'],
    fields: {
      result: [],
      results_table: ['passed_checks', 'not_applicable_checks', 'combined_table'],
      test_details: ['test_date', 'inspector', 'certificate_number', 'odometer', 'next_test_due'],
    },
    styles: { result: { padding: 6 } },
    unheaded: ['results_table'],
    headerFields: ['logo', 'company_name', 'company_address', 'company_phone'],
    footerFields: ['footer_note'],
  },
]

/**
 * Starting points for a work order: the sheet a job prints while it is open.
 * The customer's copy carries the prices and two lines to sign; the board
 * copy carries the work as a checklist, the code that opens the job on a
 * phone, and no prices at all.
 */
export const workOrderPresets: LayoutPreset[] = [
  {
    // What every work order prints until a design says otherwise: black on
    // white, one page, only what the technician and the customer need. Kept
    // equal to the built-in default, which the test holds it to.
    id: 'work-order-compact',
    documentType: 'work_order',
    template: {
      primaryColor: WORK_ORDER_TEMPLATE_DEFAULTS.primaryColor,
      headerStyle: WORK_ORDER_TEMPLATE_DEFAULTS.headerStyle,
      fontFamily: 'Helvetica',
    },
    document: { ...WORK_ORDER_DOCUMENT_STYLE },
    order: [
      'document_title',
      'customer',
      'vehicle',
      'concerns',
      'job_description',
      'condition_map',
      'parts_table',
      'labor_table',
      'totals',
      'signature',
      'footer',
    ],
    columns: { customer: 'left', vehicle: 'right' },
    plain: [
      'customer',
      'vehicle',
      'job_details',
      'job_qr',
      'concerns',
      'job_description',
      'notes',
      'signature',
    ],
    fields: {
      // The lines behind a workshop switch too: they print only for a
      // workshop that has switched them on, which wants them on the sheet.
      customer: ['customer_name', 'customer_phone', 'customer_reference'],
      vehicle: [
        'vehicle_name',
        'license_plate',
        'mileage',
        'hsn_tsn',
        'fleet_number',
        'meter_readings',
      ],
      document_title: ['title', 'invoice_number', 'date', 'license_plate'],
      job_details: ['status', 'technician', 'scheduled', 'promised'],
      signature: ['inspector_line', 'inspector_name', 'date_line', 'customer_line'],
    },
    styles: {
      labor_table: { backgroundColor: '#ffffff', borderWidth: 0.5 },
      parts_table: { backgroundColor: '#ffffff', borderWidth: 0.5 },
    },
    headerFields: ['logo', 'company_name', 'company_address', 'company_phone'],
    footerFields: ['footer_note'],
  },
  {
    // The fuller counter copy: the whole customer and vehicle, the service,
    // the findings, the warranty, in the workshop's colour.
    id: 'work-order-standard',
    documentType: 'work_order',
    template: { primaryColor: '#d97706', headerStyle: 'standard', fontFamily: 'Helvetica' },
    document: { fontSize: 10, rowPadding: 5, margin: 40, stripes: true },
    order: [
      'header',
      'document_title',
      'customer',
      'vehicle',
      'service',
      'job_details',
      'job_qr',
      'concerns',
      'job_description',
      'condition_map',
      'labor_table',
      'parts_table',
      'findings',
      'totals',
      'notes',
      'attached_documents',
      'warranty',
      'signature',
      'footer',
    ],
    columns: {
      customer: 'left',
      vehicle: 'left',
      service: 'right',
      job_details: 'right',
      job_qr: 'right',
    },
    fields: {
      // Every customer line a design shows unasked; the opt-in ones stay off.
      customer: BUILTIN_CUSTOMER_FIELDS.map((f) => f.id as string).filter((id) =>
        fieldShownUnasked('customer', id, 'work_order')
      ),
      vehicle: BUILTIN_VEHICLE_FIELDS.map((f) => f.id as string).filter((id) =>
        fieldShownUnasked('vehicle', id, 'work_order')
      ),
      job_details: BUILTIN_JOB_DETAILS_FIELDS.map((f) => f.id as string),
    },
    styles: { labor_table: {}, parts_table: {} },
    headerFields: ALL_HEADER_FIELDS,
    footerFields: ['footer_note', 'portal_link'],
  },
  {
    // The board copy: the plate large in the strip, the job's facts, the
    // work as boxes to tick, the code to scan, and nothing about money.
    id: 'work-order-job-sheet',
    documentType: 'work_order',
    template: { primaryColor: '#111827', headerStyle: 'compact', fontFamily: 'Helvetica' },
    document: { accentColor: '#111827', fontSize: 10, rowPadding: 6, stripes: false },
    order: [
      'header',
      'document_title',
      'vehicle',
      'customer',
      'job_details',
      'job_qr',
      'concerns',
      'job_description',
      'condition_map',
      'work_checklist',
      'findings',
      'notes',
      'signature',
      'footer',
    ],
    columns: { vehicle: 'left', customer: 'left', job_details: 'right', job_qr: 'right' },
    plain: ['customer', 'vehicle', 'job_details', 'job_qr', 'concerns', 'job_description', 'notes'],
    fields: {
      document_title: ['title', 'invoice_number', 'license_plate', 'date'],
      job_details: ['status', 'technician', 'scheduled', 'promised', 'work_bay'],
      signature: ['inspector_line', 'inspector_name', 'date_line'],
    },
    headerFields: ['logo', 'company_name', 'company_phone'],
    footerFields: ['footer_note'],
  },
  {
    // The bank transfer invoice's look for the job: the workshop's name and
    // numbers aligned on the left, the customer on the right, the car as one
    // band. No account and no payment reference: nothing is owed yet.
    id: 'work-order-supplier',
    documentType: 'work_order',
    template: { primaryColor: '#1f3a4d', headerStyle: 'standard', fontFamily: 'Open Sans' },
    document: { fontSize: 8, rowPadding: 2, margin: 32, accentColor: '#1f3a4d' },
    order: [
      'header',
      'document_title',
      'bank_account',
      'customer',
      'vehicle',
      'concerns',
      'job_description',
      'condition_map',
      'parts_table',
      'labor_table',
      'signature',
      'totals',
      'footer',
    ],
    columns: { bank_account: 'left', customer: 'right', signature: 'left', totals: 'right' },
    plain: ['customer', 'vehicle', 'concerns', 'job_description', 'signature'],
    variants: { bank_account: 'supplier', vehicle: 'line' },
    unheaded: ['vehicle'],
    styles: {
      header: { align: 'left' },
      document_title: { borderColor: '#ffffff' },
      customer: { padding: 0 },
      concerns: { padding: 0 },
      job_description: { padding: 0 },
      vehicle: { padding: 8, backgroundColor: '#eef2f6' },
      parts_table: { dense: true, backgroundColor: '#eef2f6', textColor: '#1f2937' },
      labor_table: { dense: true, backgroundColor: '#eef2f6', textColor: '#1f2937' },
    },
    orderedFields: {
      customer: [
        'customer_company',
        'customer_name',
        'customer_address',
        'customer_phone',
        'customer_reference',
      ],
      vehicle: [
        'vehicle_name',
        'license_plate',
        'vin',
        'mileage',
        'fleet_number',
        'meter_readings',
      ],
      bank_account: ['company_name', 'org_number', 'vat_number', 'company_address'],
    },
    fields: {
      document_title: ['title', 'invoice_number', 'date', 'license_plate'],
      signature: ['date_line', 'customer_line'],
    },
    headerFields: ['logo'],
    footerFields: ['company_email', 'company_phone'],
  },
]

/** The starting points for one document. */
export function presetsFor(documentType: LayoutDocumentType): LayoutPreset[] {
  if (documentType === 'certificate') return certificatePresets
  if (documentType === 'work_order') return workOrderPresets
  return layoutPresets
}

/**
 * Fields a template shows on an invoice but leaves off a quote: a quote asks
 * for no payment yet, so the account and the payment reference stay hidden
 * there until the workshop switches them on.
 */
const INVOICE_ONLY_FIELDS: Record<string, string[]> = {
  bank_account: ['bank_account', 'payment_reference'],
}

/**
 * Build a full layout from a preset. Sections the preset does not mention are
 * kept but hidden, so nothing a workshop had configured is thrown away by
 * trying a preset on and picking another. `forType` is the document it is
 * applied to, when that differs from the template's own (an invoice template
 * used for a quote).
 */
export function buildLayoutFromPreset(
  preset: LayoutPreset,
  forType?: LayoutDocumentType
): InvoiceLayoutConfig {
  const rank = new Map(preset.order.map((id, index) => [id, index]))
  const plain = new Set(preset.plain ?? [])
  const unheaded = new Set(preset.unheaded ?? [])
  const documentType = preset.documentType ?? 'invoice'
  const defaults = getDefaultLayout(documentType)

  const sections = sectionsFor(documentType).map((builtin, index) => {
    const base = defaults.sections.find((s) => s.id === builtin.id)
    const position = rank.get(builtin.id)
    // Only these two sections take a field list from a preset. Every other
    // section keeps the fields it already had: filtering them against the
    // footer's list, as this line once did, hid the customer, the vehicle and
    // the service block entirely.
    const fieldsFor =
      builtin.id === 'header'
        ? preset.headerFields
        : builtin.id === 'footer'
          ? preset.footerFields
          : preset.fields?.[builtin.id]
    const style = preset.styles?.[builtin.id]
    const variant = preset.variants?.[builtin.id]
    const ordered = preset.orderedFields?.[builtin.id]

    return {
      ...base,
      id: builtin.id,
      visible: position !== undefined,
      // Hidden sections sort after every visible one, in their built-in order.
      order: position ?? preset.order.length + index,
      column: preset.columns?.[builtin.id],
      boxed: plain.has(builtin.id) ? false : undefined,
      ...(unheaded.has(builtin.id) ? { heading: false } : {}),
      ...(style ? { style } : {}),
      ...(variant ? { variant } : {}),
      fields: ordered
        ? [
            ...ordered.map((id) => ({
              id,
              visible: !(forType === 'quote' && INVOICE_ONLY_FIELDS[builtin.id]?.includes(id)),
            })),
            ...(base?.fields ?? [])
              .filter((f) => !ordered.includes(f.id))
              .map((f) => ({ ...f, visible: false })),
          ]
        : fieldsFor
          ? base?.fields?.map((f) => ({ ...f, visible: fieldsFor.includes(f.id) }))
          : base?.fields,
    }
  })

  return {
    sections,
    ...(preset.document ? { document: preset.document } : {}),
    ...(documentType !== 'invoice' ? { documentType } : {}),
  }
}
