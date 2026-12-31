/**
 * One place that turns an invoice into what the renderers take.
 *
 * Four routes used to assemble this by hand from live rows: the protected
 * PDF, the public share page, the shared PDF builder behind the customer
 * portal and the share link, and the email. Each read the workshop's
 * settings, the customer, the vehicle and the layout as they were at that
 * moment, so a customer who moved house rewrote every invoice ever sent to
 * them. Now there is one assembler, and it has two sources: live rows for a
 * draft, and the snapshots an invoice was issued with for everything else.
 *
 * Invoices sent before issuing existed keep printing from live rows until
 * they are sent again or frozen from invoice settings; nothing is captured
 * behind the workshop's back on a read.
 *
 * The result is the print builders' input, with the design as a source the
 * issue step can freeze. What a caller adds on top is whatever is not part
 * of the document: portal links, the Telegram code, Torqvoice branding, and
 * the reader's translations.
 */

import { printableMeterReadings } from '@/features/meters/Lib/meters.server'
import { NO_EQUIPMENT, printableEquipment } from '@/features/equipment/Lib/equipmentPrint.server'
import { findingLine } from '@/features/fault-codes/Lib/codes'
import { resolveCurrencyCode, resolveCurrencyFormat } from '@/lib/currencies'
import { readFile } from 'fs/promises'
import { documentCustomerId } from '@/features/invoices/Lib/telegramQr'
import { db } from '@/lib/db'
import { resolveWorkshopTimeZone, startOfZonedDay } from '@/lib/timezone'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { resolveUploadPath } from '@/lib/resolve-upload-path'
import { isOwnUploadUrl } from '@/lib/upload-url'
import { formatDateForPdf } from '@/lib/format'
import { legacyCustomFieldText } from '@/features/custom-fields/Lib/customFieldText'
import {
  getCustomFieldsForPrint,
  getRecordCustomFieldsForPrint,
} from '@/features/custom-fields/Lib/getCustomFieldsForPrint'
import { fleetNumberEnabledIn, gateFleetNumber } from '@/features/vehicles/Lib/fleetNumberSetting'
import {
  type InvoiceLayoutConfig,
  mergeWithDefaults,
  withUnmentionedSwitchGatedOff,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import type {
  InvoiceData,
  InvoiceSettingsProps,
  PaymentSummary,
  TemplateConfig,
  WorkshopInfo,
} from '@/features/vehicles/Components/invoice-pdf/types'
import {
  designSourceFromSettings,
  designSourceFromSnapshot,
  designSourceFromStored,
  templateConfigFromSource,
  type DesignSource,
} from '@/features/invoice-designer/Lib/designSource'
import { assetDataUri } from '@/features/invoice-designer/Lib/designSnapshots'
import {
  designRuleSubjectOf,
  findRuleDesign,
} from '@/features/invoice-designer/Lib/designRules.server'
import { memberSignatureDataUri } from '@/features/signatures/Lib/memberSignature.server'
import {
  photoSourceDataUri,
  photoSourceFromSnapshot,
  sharpPhotoPrint,
  vehiclePhotoForDesign,
  vehiclePhotoForDesigner,
  vehiclePhotoPrint,
} from '@/features/invoice-designer/Lib/vehiclePhoto.server'
import { vehicleBlockTone, vehiclePhotoStyleOf } from '@/features/invoice-designer/Lib/vehiclePhoto'
import {
  readIssuedInvoiceData,
  capturedAtOf,
  isInvoiceLocked,
  OUT_EINVOICES,
  rendersFromIssue,
  thawConditionMap,
  thawEquipment,
  thawInspectionResults,
  type InvoiceConditionMap,
  type IssuedInvoiceData,
  wasIssuedBeforeTracking,
} from './issuedInvoice'
import { gateTypeKey, typeKeyEnabledIn } from '@/features/vehicles/Lib/typeKeySetting'
import {
  invoiceReferencePrints,
  gateCustomerReference,
} from '@/features/customer-reference/Lib/referenceSetting'
import { getFeatures } from '@/lib/features'
import { LOCK_SETTING_KEYS, readDocumentLockSettings } from '@/lib/document-lock'
import { isCancelled } from '@/features/work-order-statuses/Lib/stages'
import {
  loadMarkTypeRows,
  loadVisitConditionMap,
} from '@/features/condition-map/Lib/loadMarks.server'
import {
  type InspectionResults,
  inspectionResultsWanted,
} from '@/features/inspections/Lib/inspectionResults'
import {
  inspectionResultsFor,
  loadDefectPhotos,
  loadLinkedInspectionResults,
} from '@/features/inspections/Lib/linkedInspectionResults.server'

const PARTY_SELECT = {
  name: true,
  email: true,
  phone: true,
  address: true,
  company: true,
  taxId: true,
  customerNumber: true,
  invoiceDesignId: true,
} as const

const RECORD_INCLUDE = {
  partItems: true,
  laborItems: true,
  attachments: true,
  payments: { orderBy: { date: 'desc' as const } },
  eInvoices: OUT_EINVOICES,
  // The linked technician's current name is the source of truth; the stored
  // techName string is only a fallback for records without the link.
  technician: { select: { name: true } },
  customer: { select: PARTY_SELECT },
  vehicle: {
    select: {
      // Whose car it is, for the Telegram code that links the scanner to them.
      customerId: true,
      make: true,
      model: true,
      year: true,
      vin: true,
      licensePlate: true,
      hsn: true,
      tsn: true,
      fleetNumber: true,
      mileage: true,
      customer: { select: PARTY_SELECT },
    },
  },
  issuedDesignSnapshot: true,
  issuedLogoSnapshot: true,
  issuedSignatureSnapshot: true,
  issuedVehiclePhotoSnapshot: true,
  // Whoever opened the job signs it.
  createdBy: { select: { id: true, name: true } },
}

export type InvoiceRecordForPrint = NonNullable<Awaited<ReturnType<typeof loadRecord>>>

async function loadRecord(recordId: string) {
  return db.serviceRecord.findUnique({ where: { id: recordId }, include: RECORD_INCLUDE })
}

export type PrintMode = 'auto' | 'live'

export interface AssembleOptions {
  /**
   * `auto` prints an issued invoice from its snapshots and a draft from live
   * rows. `live` always reads the rows, which is what issuing itself needs.
   */
  mode?: PrintMode
  /**
   * How much of the linked inspection to read for a design that prints its
   * results. `print`, the default, reads the checks and the defects'
   * photographs. `rows` leaves the photographs, which is all issuing needs:
   * a snapshot keeps where they are, not the pictures. `none` is for the
   * work order, which prints from the same job by its own design.
   */
  inspectionResults?: 'print' | 'rows' | 'none'
  /**
   * Whether to read the vehicle's photo for a design that prints it. Off for
   * the work order, which reads it for its own design.
   */
  vehiclePhoto?: boolean
  /**
   * How long to wait for the vehicle's photo before the sheet goes without
   * it. Issuing waits longer (ISSUE_PHOTO_WAIT_MS), since it keeps the photo
   * for good; every other sheet waits the usual few seconds.
   */
  photoWaitMs?: number
  /**
   * `printed`, the default, reads what the design prints. `all` also reads
   * what it leaves off today, for the designer, where a section can be
   * switched on over the real document: the inspection's results, without
   * their photographs, and the vehicle's photo in its sharp form alone.
   */
  content?: 'printed' | 'all'
}

export interface InvoicePrintAssembly {
  record: InvoiceRecordForPrint
  organizationId: string
  org: { name: string; portalSlug: string | null } | null
  /** The workshop's live settings, for what is not part of the document. */
  settingsMap: Record<string, string>
  /** Set when the sheet comes from what was issued rather than live rows. */
  issuedAt: Date | null
  /**
   * Whether the look is frozen too. An issued invoice whose frozen design
   * cannot be read prints its issued content in the workshop's current look.
   */
  designFrozen: boolean
  data: InvoiceData
  workshop: WorkshopInfo
  invoiceSettings: InvoiceSettingsProps
  serviceType: 'automotive' | 'marine'
  taxLabel?: string
  template: TemplateConfig
  layoutConfig: InvoiceLayoutConfig
  logoDataUri?: string
  /** Who signs the sheet: whoever opened the job, with their saved signature. */
  signer: PrintSigner
  paymentSummary?: PaymentSummary
  /** The look in the shape a snapshot stores. */
  designSource: DesignSource
  /** What the print labels derive from: the frozen service type and tax label. */
  labelSettings: Record<string, string>
  /**
   * The car's condition this visit: the job's drop-off and its linked
   * inspection, as issued on an issued invoice. Absent when nothing was noted.
   */
  conditionMap?: InvoiceConditionMap | null
  /**
   * The checks of the inspection linked to the job, when the design prints
   * Defects or All Results: as they stand for a draft, as issued on an issued
   * invoice. Absent when the design prints neither or there is no inspection.
   */
  inspectionResults?: InspectionResults | null
  /**
   * The vehicle's photo as an issue keeps it: the resized, sharp copy, as a
   * data URI. Set only on a live assembly whose design prints the photo.
   */
  vehiclePhotoSource?: string
}

export interface PrintSigner {
  name: string
  dataUri?: string
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
}

async function loadLogoDataUri(logoPath: string): Promise<string | undefined> {
  if (!logoPath) return undefined
  try {
    const buffer = await readFile(resolveUploadPath(logoPath))
    const ext = logoPath.split('.').pop()?.toLowerCase() || 'png'
    return `data:${MIME_BY_EXT[ext] || 'image/png'};base64,${buffer.toString('base64')}`
  } catch {
    return undefined
  }
}

/** The little of an invoice that decides which design it prints with. */
export interface DesignSubject {
  designId: string | null
  vehicleId: string | null
}

/** The design an invoice resolves to: a saved one by id and name, or the workshop default. */
export interface ResolvedDesign {
  source: DesignSource
  /** Null for the workshop default, which is settings rather than a saved design. */
  id: string | null
  name: string | null
}

/**
 * The design a draft prints with: the invoice's own choice, then the
 * customer's, then whatever the settings describe. A choice that points at
 * a design of another workshop or of the wrong document type is ignored,
 * not trusted.
 */
export async function resolveLiveDesign(
  organizationId: string,
  settingsMap: Record<string, string>,
  record: DesignSubject,
  customerDesignId: string | null | undefined
): Promise<ResolvedDesign> {
  // The invoice's own choice, then its customer's, then whichever design
  // volunteers for this kind of invoice, then the workshop default.
  for (const id of [record.designId, customerDesignId]) {
    if (!id) continue
    const row = await db.documentDesign.findFirst({
      where: { id, organizationId, documentType: 'invoice' },
      select: { id: true, name: true, layout: true, template: true },
    })
    const source = row ? designSourceFromStored(row.layout, row.template) : null
    if (row && source) return { source, id: row.id, name: row.name }
  }
  const byRule = await findRuleDesign(organizationId, designRuleSubjectOf(record))
  const ruled = byRule ? designSourceFromStored(byRule.layout, byRule.template) : null
  if (byRule && ruled) return { source: ruled, id: byRule.id, name: byRule.name }
  return { source: designSourceFromSettings(settingsMap, 'invoice'), id: null, name: null }
}

/**
 * Whether the design this job's invoice prints with has Vehicle Condition
 * switched on, which puts the map on every invoice. The drop-off tab shows
 * its own switch as already made when it is.
 */
export async function invoiceDesignPrintsConditionMap(
  organizationId: string,
  record: DesignSubject,
  customerDesignId: string | null | undefined
): Promise<boolean> {
  const settings = await db.appSetting.findMany({
    where: { organizationId },
    select: { key: true, value: true },
  })
  const settingsMap: Record<string, string> = {}
  for (const s of settings) settingsMap[s.key] = s.value
  const { source } = await resolveLiveDesign(organizationId, settingsMap, record, customerDesignId)
  const layout = mergeWithDefaults(source.layout)
  return layout.sections.find((s) => s.id === 'condition_map')?.visible === true
}

/** A design together with the logo it prints. */
export interface DesignLook {
  designSource: DesignSource
  logoDataUri?: string
}

/**
 * A design plus the logo it points at, which is the design's own if it sets
 * one and the workshop's otherwise.
 */
export async function designLook(
  settingsMap: Record<string, string>,
  designSource: DesignSource
): Promise<DesignLook> {
  const logoPath =
    designSource.template.logoUrl?.trim() || settingsMap[SETTING_KEYS.COMPANY_LOGO]?.trim() || ''
  return { designSource, logoDataUri: await loadLogoDataUri(logoPath) }
}

/**
 * The look an invoice would print with right now. Split out of the live
 * assembly because re-applying a design to an issued invoice needs exactly
 * this and nothing else, and building a whole sheet per invoice to get it
 * would make a bulk run crawl.
 */
export async function currentLook(
  organizationId: string,
  settingsMap: Record<string, string>,
  record: DesignSubject,
  customerDesignId: string | null | undefined
): Promise<DesignLook> {
  const { source } = await resolveLiveDesign(organizationId, settingsMap, record, customerDesignId)
  return designLook(settingsMap, source)
}

/** Exported for the tests that pin down what an absent setting means. */
export function liveInvoiceSettings(settingsMap: Record<string, string>): InvoiceSettingsProps {
  return {
    bankAccount: settingsMap['invoice.bankAccount'] || '',
    orgNumber: settingsMap['invoice.orgNumber'] || '',
    // Shared with e-invoicing, which sends the same number. Printed only where
    // a design switches the VAT line on.
    vatNumber: settingsMap['einvoice.vatNumber']?.trim() || '',
    paymentTerms: settingsMap['invoice.paymentTerms'] || '',
    footerNote: settingsMap['invoice.footerNote'] || '',
    // Absent means shown. These two predate the designer, when the invoice
    // settings page carried a switch for each; the designer replaced them with
    // the header's own field switches and the switch was deleted, so no
    // organization onboarded since has ever had the row. Read as `=== 'true'`
    // they were false for all of them, and the org number could not be printed
    // in the header at all, whatever the designer showed. An organization that
    // did turn the old switch off still has its 'false' and is still obeyed.
    showBankAccount: settingsMap['invoice.showBankAccount'] !== 'false',
    showOrgNumber: settingsMap['invoice.showOrgNumber'] !== 'false',
    lineItemsInclTax: settingsMap['invoice.lineItemsInclTax'] === 'true',
    dueDays: Number(settingsMap['invoice.dueDays']) || 0,
    currencyCode: resolveCurrencyCode(settingsMap['workshop.currencyCode']),
    currencyFormat: resolveCurrencyFormat(settingsMap['workshop.currencyFormat']),
    unitSystem: settingsMap['workshop.unitSystem'] || 'imperial',
    dateFormat: settingsMap['workshop.dateFormat'] || undefined,
    timeFormat: settingsMap['workshop.timeFormat'] || undefined,
    timezone: settingsMap['workshop.timezone'] || undefined,
  }
}

function paymentSummaryOf(
  record: InvoiceRecordForPrint,
  dateFormat: string | undefined,
  timezone: string | undefined
): PaymentSummary | undefined {
  if (record.payments.length === 0 && !record.manuallyPaid) return undefined
  const paidFromPayments = record.payments.reduce((sum, p) => sum + p.amount, 0)
  const effectiveTotal = record.totalAmount > 0 ? record.totalAmount : record.cost
  return {
    totalPaid: record.manuallyPaid ? effectiveTotal : paidFromPayments,
    payments: record.payments.map((p) => ({
      amount: p.amount,
      date: formatDateForPdf(p.date, dateFormat, timezone),
      paidAt: p.date,
      method: p.method,
    })),
  }
}

type Party = NonNullable<InvoiceData['customer']>

function partyOf(
  row:
    | {
        name: string
        email?: string | null
        phone?: string | null
        address?: string | null
        company?: string | null
        taxId?: string | null
        customerNumber?: string | null
      }
    | null
    | undefined
): Party | null {
  if (!row) return null
  return {
    name: row.name,
    email: row.email ?? null,
    phone: row.phone ?? null,
    address: row.address ?? null,
    company: row.company ?? null,
    taxId: row.taxId ?? null,
    customerNumber: row.customerNumber ?? null,
  }
}

export async function assembleInvoicePrint(
  recordId: string,
  options: AssembleOptions = {}
): Promise<InvoicePrintAssembly | null> {
  const mode = options.mode ?? 'auto'
  const loaded = await loadRecord(recordId)
  if (!loaded?.organizationId) return null
  const organizationId = loaded.organizationId

  const [settings, org] = await Promise.all([
    db.appSetting.findMany({ where: { organizationId }, select: { key: true, value: true } }),
    db.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, portalSlug: true },
    }),
  ])
  const settingsMap: Record<string, string> = {}
  for (const s of settings) settingsMap[s.key] = s.value

  // The customer's reference / PO is the job's own, never part of what an
  // issue freezes: an issued invoice reads it from the row like a draft, so
  // a number that arrives after the invoice went out is on it at once. A
  // workshop that has the field off gets the job without it, here, before
  // any sheet, mail or share page is built from the assembly.
  // An invoice already issued keeps printing its reference after the plan
  // loses the field.
  const record = gateCustomerReference(
    loaded,
    settingsMap[SETTING_KEYS.CUSTOMER_REFERENCE_ENABLED] === 'true' &&
      invoiceReferencePrints(settingsMap, await getFeatures(organizationId), loaded)
  )

  const lock = readDocumentLockSettings(settingsMap, LOCK_SETTING_KEYS)
  const frozen: IssuedInvoiceData | null =
    mode === 'auto' && rendersFromIssue(record, lock)
      ? readIssuedInvoiceData(record.issuedData)
      : null

  const results = options.inspectionResults ?? 'print'
  const photo = options.vehiclePhoto !== false
  const all = options.content === 'all'
  if (frozen)
    return assembleFrozen(
      record,
      organizationId,
      org,
      settingsMap,
      frozen,
      results,
      photo,
      all,
      isInvoiceLocked(record, lock)
    )
  return assembleLive(
    record,
    organizationId,
    org,
    settingsMap,
    results,
    photo,
    options.photoWaitMs,
    all
  )
}

/**
 * The observations found on the job as they print now, the newest first. One
 * since put on another work order was still found on this one, and the
 * customer has read it here, so it stays.
 */
async function openFindings(serviceRecordId: string, addedAfter?: Date) {
  const rows = await db.vehicleFinding.findMany({
    where: {
      serviceRecordId,
      OR: [{ status: { not: 'resolved' } }, { resolvedServiceRecordId: { not: serviceRecordId } }],
      ...(addedAfter ? { createdAt: { gt: addedAfter } } : {}),
    },
    select: {
      description: true,
      severity: true,
      notes: true,
      faultCode: true,
      faultMeaning: true,
    },
    orderBy: { createdAt: 'desc' },
  })
  // A fault code prints as the code and the meaning saved with it,
  // "P0420 Catalyst efficiency below threshold", never what the code
  // service says today: a print does not wait on it.
  return rows.map(({ faultCode, faultMeaning, ...f }) => ({
    ...f,
    description: findingLine({ description: f.description, faultCode, faultMeaning }),
  }))
}

/**
 * The observations a paid invoice prints: the ones kept with it, and above
 * them the ones written on the job since, for as long as it is not locked.
 *
 * The kept ones stay whatever becomes of them on the vehicle: deleting an
 * observation there must not take it off this invoice.
 */
async function issuedFindings(
  record: InvoiceRecordForPrint,
  frozen: IssuedInvoiceData,
  locked: boolean
) {
  const kept = (frozen.findings ?? []).map((f) => ({ ...f, notes: f.notes ?? null }))
  const capturedAt = capturedAtOf(record)
  if (locked || !capturedAt || isCancelled(record.status)) return kept

  // A copy an older version took of an old invoice carries the date it was
  // sent, not the later one it was taken, so some may be on it already.
  const key = (f: { description: string; severity: string; notes: string | null }) =>
    JSON.stringify([f.description, f.severity, f.notes])
  const already = new Set(kept.map(key))
  const since = await openFindings(record.id, capturedAt)
  return [...since.filter((f) => !already.has(key(f))), ...kept]
}

async function assembleLive(
  record: InvoiceRecordForPrint,
  organizationId: string,
  org: InvoicePrintAssembly['org'],
  settingsMap: Record<string, string>,
  results: NonNullable<AssembleOptions['inspectionResults']>,
  photo: boolean,
  photoWaitMs: number | undefined,
  all: boolean
): Promise<InvoicePrintAssembly> {
  const customerRow = record.customer ?? record.vehicle?.customer ?? null
  const [findings, customFields, look, signatureDataUri, conditionMap] = await Promise.all([
    openFindings(record.id),
    getCustomFieldsForPrint(organizationId, record.id, 'service_record'),
    currentLook(organizationId, settingsMap, record, customerRow?.invoiceDesignId),
    memberSignatureDataUri(organizationId, record.createdBy?.id),
    loadVisitConditionMap(organizationId, record.vehicleId, {
      serviceRecordId: record.id,
      linkedInspectionId: record.inspectionId,
    }).then(async (map) =>
      map
        ? {
            ...map,
            onInvoice: record.conditionMapOnInvoice,
            types: await loadMarkTypeRows(organizationId),
          }
        : null
    ),
  ])
  const { designSource, logoDataUri } = look

  const invoiceSettings = liveInvoiceSettings(settingsMap)
  const workshop: WorkshopInfo = {
    name: org?.name || '',
    address: settingsMap['workshop.address'] || '',
    phone: settingsMap['workshop.phone'] || '',
    email: settingsMap['workshop.email'] || '',
    slogan: settingsMap['workshop.slogan'] || undefined,
  }
  const serviceType = settingsMap['workshop.serviceType'] === 'marine' ? 'marine' : 'automotive'
  const taxLabel = settingsMap['workshop.taxLabel']?.trim() || undefined
  const template = templateConfigFromSource(designSource)

  // The linked inspection as it stands, read only for a design that prints
  // its results: every other invoice costs no query more than it did.
  const inspectionResults =
    results === 'none'
      ? null
      : all
        ? await loadLinkedInspectionResults(organizationId, record.vehicleId, record.inspectionId, {
            photos: false,
            customerId: documentCustomerId(record),
          })
        : await inspectionResultsFor(
            organizationId,
            {
              vehicleId: record.vehicleId,
              inspectionId: record.inspectionId,
              customerId: documentCustomerId(record),
            },
            template.layoutConfig!,
            { photos: results === 'print' }
          )

  // The fleet number for a workshop that has that field on, and the vehicle's
  // and customer's own custom fields for one that has defined any.
  const fleetNumberOn =
    settingsMap[SETTING_KEYS.VEHICLE_FLEET_NUMBER_ENABLED] === 'true' &&
    fleetNumberEnabledIn(settingsMap, await getFeatures(organizationId))
  const recordCustomFields = await getRecordCustomFieldsForPrint(organizationId, {
    vehicleId: record.vehicleId,
    customerId: documentCustomerId(record),
  })
  // The readings taken on this job of the vehicle's other meters, for a
  // workshop that has meters; a design prints them only where it places them.
  const meterReadings = record.vehicle
    ? await printableMeterReadings(organizationId, {
        jobId: record.id,
        vehicleId: record.vehicleId,
      })
    : []
  // What is fitted to the vehicle, both the items this job works on and
  // everything on it, for a workshop that records equipment; a design
  // prints one list only where it places the Equipment section.
  const equipment = record.vehicle
    ? await printableEquipment(organizationId, { jobId: record.id, vehicleId: record.vehicleId })
    : NO_EQUIPMENT
  // The vehicle's photo, read only for a design that prints it.
  const vehiclePhoto: Awaited<ReturnType<typeof vehiclePhotoForDesign>> =
    photo && record.vehicle && !all
      ? await vehiclePhotoForDesign(
          organizationId,
          record.vehicleId,
          template.layoutConfig,
          template,
          { waitMs: photoWaitMs }
        )
      : {}

  const data: InvoiceData = {
    ...record,
    // A draft is dated the day it is issued (invoiceDateAtIssue), so until
    // then it prints the workshop's today: the date it would go out with.
    // An invoice sent or paid before issuing tracked it is no draft: it
    // keeps printing the date it went out with.
    invoiceDate:
      record.invoiceDate ??
      (record.issuedAt || wasIssuedBeforeTracking(record)
        ? null
        : startOfZonedDay(
            new Date(),
            resolveWorkshopTimeZone(
              settingsMap[SETTING_KEYS.TIMEZONE],
              settingsMap[SETTING_KEYS.TIMEZONE_DETECTED]
            )
          )),
    customer: partyOf(record.customer),
    vehicle: record.vehicle
      ? {
          ...gateFleetNumber(
            gateTypeKey(record.vehicle, typeKeyEnabledIn(settingsMap)),
            fleetNumberOn
          ),
          meterReadings,
          customer: partyOf(record.vehicle.customer),
        }
      : null,
    customFields,
    recordCustomFields,
    findings,
    equipment,
    vehiclePhoto:
      photo && all
        ? await vehiclePhotoForDesigner(organizationId, record.vehicle ? record.vehicleId : null)
        : vehiclePhoto.print,
  }

  return {
    record,
    organizationId,
    org,
    settingsMap,
    issuedAt: null,
    designFrozen: false,
    data,
    workshop,
    invoiceSettings,
    serviceType,
    taxLabel,
    template,
    layoutConfig: template.layoutConfig!,
    logoDataUri,
    signer: { name: record.createdBy?.name ?? '', dataUri: signatureDataUri },
    paymentSummary: paymentSummaryOf(record, invoiceSettings.dateFormat, invoiceSettings.timezone),
    designSource,
    labelSettings: {
      'workshop.serviceType': serviceType,
      'workshop.taxLabel': taxLabel ?? '',
      'workshop.orgNumberLabel': settingsMap['workshop.orgNumberLabel'] ?? '',
      'workshop.vatNumberLabel': settingsMap['workshop.vatNumberLabel'] ?? '',
      'workshop.documentSecondLocale': settingsMap['workshop.documentSecondLocale'] ?? '',
    },
    conditionMap,
    inspectionResults,
    vehiclePhotoSource: vehiclePhoto.source ? photoSourceDataUri(vehiclePhoto.source) : undefined,
  }
}

async function assembleFrozen(
  record: InvoiceRecordForPrint,
  organizationId: string,
  org: InvoicePrintAssembly['org'],
  settingsMap: Record<string, string>,
  frozen: IssuedInvoiceData,
  results: NonNullable<AssembleOptions['inspectionResults']>,
  photo: boolean,
  all: boolean,
  locked: boolean
): Promise<InvoicePrintAssembly> {
  const snapshot = record.issuedDesignSnapshot
  const frozenSource = snapshot && designSourceFromSnapshot(snapshot.layout, snapshot.template)
  // A snapshot that cannot be read falls back to the live look rather than
  // to nothing: the words on the sheet are still the frozen ones. A frozen
  // look that never mentions a field behind a workshop switch was frozen
  // before that field existed and printed none: the reference, read from the
  // job as it stands, never joins a copy that went out without the line.
  const designSource = frozenSource
    ? { ...frozenSource, layout: withUnmentionedSwitchGatedOff(frozenSource.layout) }
    : designSourceFromSettings(settingsMap, 'invoice')
  const template = templateConfigFromSource(designSource)
  const logoDataUri = record.issuedLogoSnapshot
    ? assetDataUri(record.issuedLogoSnapshot)
    : undefined

  const invoiceSettings: InvoiceSettingsProps = {
    ...frozen.invoiceSettings,
    currencyCode: resolveCurrencyCode(frozen.invoiceSettings.currencyCode),
    currencyFormat: resolveCurrencyFormat(frozen.invoiceSettings.currencyFormat),
  }
  const serviceType = frozen.serviceType === 'marine' ? 'marine' : 'automotive'
  const taxLabel = frozen.taxLabel?.trim() || undefined
  const customer = frozen.customer ? partyOf(frozen.customer) : null
  const technicianName = frozen.technicianName ?? null

  const data: InvoiceData = {
    ...record,
    // The job's reading as issued. An invoice issued before it was kept has
    // none, and prints the job's reading as it stands, as it always did.
    mileage: frozen.jobMileage !== undefined ? frozen.jobMileage : record.mileage,
    techName: technicianName ?? record.techName,
    technician: technicianName ? { name: technicianName } : null,
    customer,
    vehicle: frozen.vehicle
      ? {
          make: frozen.vehicle.make,
          model: frozen.vehicle.model,
          year: frozen.vehicle.year,
          vin: frozen.vehicle.vin ?? null,
          licensePlate: frozen.vehicle.licensePlate ?? null,
          hsn: frozen.vehicle.hsn ?? null,
          tsn: frozen.vehicle.tsn ?? null,
          // As issued. An invoice issued before the field existed has none
          // and prints none: it never borrows the vehicle's number of today.
          fleetNumber: frozen.vehicle.fleetNumber ?? null,
          // Likewise the meter readings it was issued with: none for one
          // issued before meters, never today's.
          meterReadings: frozen.vehicle.meterReadings ?? [],
          mileage: frozen.vehicle.mileage ?? record.vehicle?.mileage ?? 0,
          customer: null,
        }
      : null,
    // The snapshot holds the raw value. One issued before custom fields
    // followed the workshop's language keeps the wording it was sent with.
    customFields: (frozen.customFields ?? []).map((cf) =>
      cf.format === 'workshop'
        ? cf
        : { ...cf, display: legacyCustomFieldText(cf.value, cf.fieldType) }
    ),
    // The vehicle's and customer's fields as they stood at issue; none on an
    // invoice issued before they could be printed.
    recordCustomFields: frozen.recordCustomFields ?? [],
    findings: await issuedFindings(record, frozen, locked),
    // The equipment it was issued with: none for one issued before equipment
    // was recorded, never today's.
    equipment: thawEquipment(frozen.equipment),
    // The photo it was issued with, made ready for the design it prints
    // with now. One issued before photos, or by a design that printed none,
    // kept none and prints none: it never borrows the vehicle's photo of
    // today, and a photo deleted since changes nothing.
    vehiclePhoto:
      photo && record.issuedVehiclePhotoSnapshot
        ? all
          ? sharpPhotoPrint(await photoSourceFromSnapshot(record.issuedVehiclePhotoSnapshot))
          : await vehiclePhotoPrint(
              await photoSourceFromSnapshot(record.issuedVehiclePhotoSnapshot),
              vehiclePhotoStyleOf(template.layoutConfig),
              () => vehicleBlockTone(template.layoutConfig ?? {}, template)
            )
        : undefined,
  }

  // The inspection's checks as they were when issued. An invoice issued
  // before it printed them, or by a design that printed neither section,
  // froze none and prints none: it never borrows today's results. The
  // defects' photographs are read again from where they were stored, for a
  // design that shows them; one deleted since is left out. A snapshot is
  // stored data like any other, so only an address in this workshop's own
  // uploads is ever read for it.
  const wanted = inspectionResultsWanted(template.layoutConfig!)
  const thawed =
    results !== 'none' && (all || wanted.wanted)
      ? thawInspectionResults(frozen.inspectionResults)
      : null
  const inspectionResults =
    thawed && !all && wanted.photos && results === 'print'
      ? {
          ...thawed,
          itemPhotos: await loadDefectPhotos(
            thawed.items.map((item) => ({
              ...item,
              imageUrls: (item.imageUrls ?? []).filter((url) =>
                isOwnUploadUrl(url.replace('/api/files/', '/api/protected/files/'), organizationId)
              ),
            }))
          ),
        }
      : thawed

  return {
    record,
    organizationId,
    org,
    settingsMap,
    issuedAt: capturedAtOf(record),
    designFrozen: Boolean(frozenSource),
    data,
    workshop: { ...frozen.workshop, slogan: frozen.workshop.slogan || undefined },
    invoiceSettings,
    serviceType,
    taxLabel,
    template,
    layoutConfig: template.layoutConfig!,
    logoDataUri,
    // Invoices issued before signatures existed froze no signer, and print
    // the line unsigned rather than borrowing today's signature.
    signer: {
      name: frozen.signerName ?? '',
      dataUri: record.issuedSignatureSnapshot
        ? assetDataUri(record.issuedSignatureSnapshot)
        : undefined,
    },
    paymentSummary: paymentSummaryOf(record, invoiceSettings.dateFormat, invoiceSettings.timezone),
    designSource,
    labelSettings: {
      'workshop.serviceType': serviceType,
      'workshop.taxLabel': taxLabel ?? '',
      'workshop.orgNumberLabel': settingsMap['workshop.orgNumberLabel'] ?? '',
      'workshop.vatNumberLabel': settingsMap['workshop.vatNumberLabel'] ?? '',
      'workshop.documentSecondLocale': settingsMap['workshop.documentSecondLocale'] ?? '',
    },
    // As it was when issued. An invoice issued before it printed the map has
    // none, and never borrows today's marks.
    conditionMap: thawConditionMap(frozen.conditionMap),
    inspectionResults,
  }
}

/** The document's number as the file and the subject line spell it. */
export function invoiceNumberOf(record: { invoiceNumber: string | null; id: string }): string {
  return record.invoiceNumber || `INV-${record.id.slice(-8).toUpperCase()}`
}
