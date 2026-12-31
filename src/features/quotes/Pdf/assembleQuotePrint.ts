/**
 * A quote as the print builder takes it: its rows, the workshop's details and
 * the reader's words, without what only a file or a page adds (the logo's
 * bytes, the attachments). The PDF and the designer showing a real quote
 * both start from here.
 */

import { printableMeterReadings } from '@/features/meters/Lib/meters.server'
import {
  vehiclePhotoForDesigner,
  vehiclePhotoForDocument,
} from '@/features/invoice-designer/Lib/vehiclePhoto.server'
import { printableEquipment } from '@/features/equipment/Lib/equipmentPrint.server'
import { resolveCurrencyCode, resolveCurrencyFormat } from '@/lib/currencies'
import {
  getCustomFieldsForPrint,
  getRecordCustomFieldsForPrint,
} from '@/features/custom-fields/Lib/getCustomFieldsForPrint'
import { fleetNumberEnabledIn, gateFleetNumber } from '@/features/vehicles/Lib/fleetNumberSetting'
import { documentSigner } from '@/features/signatures/Lib/memberSignature.server'
import { quoteConditionMap } from '@/features/condition-map/Lib/loadMarks.server'
import {
  inspectionResultsFor,
  loadLinkedInspectionResults,
} from '@/features/inspections/Lib/linkedInspectionResults.server'
import { loadPrintLabels } from '@/features/invoice-designer/Pdf/printLabels'
import {
  type QuotePrintInput,
  quoteSupplierFrom,
} from '@/features/invoice-designer/Pdf/buildQuotePrint'
import { mergeWithDefaults } from '@/features/settings/Schema/invoiceLayoutSchema'
import { db } from '@/lib/db'
import { printTimeZone } from '@/lib/timezone'
import { getFeatures } from '@/lib/features'
import { typedVehicleAsSaved } from '@/features/quotes/Lib/typedVehicle'
import { getTorqvoiceLogoDataUri } from '@/lib/torqvoice-branding'
import { gateTypeKey, typeKeyEnabledIn } from '@/features/vehicles/Lib/typeKeySetting'
import {
  customerReferenceEnabledIn,
  gateCustomerReference,
} from '@/features/customer-reference/Lib/referenceSetting'

/** What the quote number is when the workshop's numbering never gave it one. */
export function quoteNumberOf(quote: { id: string; quoteNumber?: string | null }): string {
  return quote.quoteNumber || `QT-${quote.id.slice(-8).toUpperCase()}`
}

const QUOTE_INCLUDE = {
  // The sheet lists the lines in the order the workshop arranged them.
  partItems: { orderBy: { sortOrder: 'asc' as const } },
  laborItems: { orderBy: { sortOrder: 'asc' as const } },
  attachments: true,
  customer: {
    select: { name: true, email: true, phone: true, address: true, company: true, taxId: true },
  },
  vehicle: {
    select: {
      make: true,
      model: true,
      year: true,
      vin: true,
      licensePlate: true,
      hsn: true,
      tsn: true,
      fleetNumber: true,
    },
  },
} as const

/** The palette and page furniture, the quote's own where it has one and the invoice's otherwise. */
function templateFor(settingsMap: Record<string, string>) {
  const of = (key: string) => settingsMap[`quote.${key}`] || settingsMap[`invoice.${key}`]
  return {
    primaryColor: of('primaryColor') || '#d97706',
    backgroundColor: of('backgroundColor') || undefined,
    textColor: of('textColor') || undefined,
    companyTextColor: of('companyTextColor') || undefined,
    frameBorderColor: of('frameBorderColor') || undefined,
    frameShadow: settingsMap['quote.frameShadow'] ?? settingsMap['invoice.frameShadow'],
    frameRadius:
      Number(settingsMap['quote.frameRadius'] ?? settingsMap['invoice.frameRadius']) || 0,
    frameSide: ((settingsMap['quote.frameSide'] ?? settingsMap['invoice.frameSide']) === 'right'
      ? 'right'
      : 'left') as 'left' | 'right',
    fontFamily: of('fontFamily') || 'Helvetica',
    showLogo: settingsMap['invoice.showLogo'] !== 'false',
    showCompanyName: settingsMap['invoice.showCompanyName'] !== 'false',
    headerStyle: of('headerStyle') || 'standard',
    logoSize: Number(settingsMap['quote.logoSize']) || 100,
  }
}

async function loadQuote(quoteId: string, organizationId: string) {
  const quote = await db.quote.findFirst({
    where: { id: quoteId, organizationId },
    include: QUOTE_INCLUDE,
  })
  // A vehicle typed on the quote prints as a saved one does.
  return quote && { ...quote, vehicle: quote.vehicle ?? typedVehicleAsSaved(quote) }
}

export interface QuotePrintAssembly {
  quote: NonNullable<Awaited<ReturnType<typeof loadQuote>>>
  settingsMap: Record<string, string>
  input: QuotePrintInput
}

/**
 * Assembles one quote of this workshop, or null when there is none.
 *
 * `content: 'all'` also reads what today's design leaves off, for the
 * designer: the inspection's results without their photographs, and the
 * vehicle's photo in its sharp form alone.
 */
export async function assembleQuotePrint(
  quoteId: string,
  organizationId: string,
  locale: string,
  options: { content?: 'printed' | 'all' } = {}
): Promise<QuotePrintAssembly | null> {
  const all = options.content === 'all'
  const [quote, settings, org] = await Promise.all([
    loadQuote(quoteId, organizationId),
    db.appSetting.findMany({ where: { organizationId } }),
    db.organization.findUnique({ where: { id: organizationId }, select: { name: true } }),
  ])
  if (!quote) return null

  const settingsMap: Record<string, string> = {}
  for (const row of settings) settingsMap[row.key] = row.value

  const [labels, features, customFields, layoutRow, signer, conditionMap] = await Promise.all([
    // The same words the invoice and the public quote page use, marine
    // vocabulary and the workshop's tax and registration captions included.
    loadPrintLabels(locale, settingsMap, 'quote'),
    getFeatures(organizationId),
    getCustomFieldsForPrint(organizationId, quote.id, 'quote'),
    db.appSetting.findUnique({
      where: { organizationId_key: { organizationId, key: 'quote.layoutConfig' } },
    }),
    // Whoever wrote the quote signs it.
    documentSigner(organizationId, quote.userId),
    quoteConditionMap(organizationId, quote, locale),
  ])
  const layoutConfig = mergeWithDefaults(layoutRow?.value ? JSON.parse(layoutRow.value) : {})
  // What the inspection the quote was raised from found, as it stands now and
  // only for a design that prints it: a quote keeps no copy of its own.
  const inspectionResults = all
    ? await loadLinkedInspectionResults(organizationId, quote.vehicleId, quote.inspectionId, {
        photos: false,
        customerId: quote.customerId,
      })
    : await inspectionResultsFor(organizationId, quote, layoutConfig)
  const template = templateFor(settingsMap)
  // The vehicle's photo, only for a design that prints it.
  const vehiclePhoto = all
    ? await vehiclePhotoForDesigner(organizationId, quote.vehicleId)
    : await vehiclePhotoForDocument(organizationId, quote.vehicleId, layoutConfig, template)

  const input: QuotePrintInput = {
    lineItemsInclTax: settingsMap['invoice.lineItemsInclTax'] === 'true',
    data: gateCustomerReference(
      {
        ...quote,
        vehicle: quote.vehicle && {
          ...gateFleetNumber(
            gateTypeKey(quote.vehicle, typeKeyEnabledIn(settingsMap)),
            fleetNumberEnabledIn(settingsMap, features)
          ),
          // The vehicle's current meter readings, for a workshop that has meters.
          meterReadings: await printableMeterReadings(organizationId, {
            vehicleId: quote.vehicleId,
          }),
        },
        // What is fitted to the vehicle, and the items the quote works on.
        equipment: await printableEquipment(organizationId, {
          quoteId: quote.id,
          vehicleId: quote.vehicleId,
        }),
        vehiclePhoto,
      },
      customerReferenceEnabledIn(settingsMap, features)
    ),
    workshop: {
      name: org?.name || '',
      address: settingsMap['workshop.address'] || '',
      phone: settingsMap['workshop.phone'] || '',
      email: settingsMap['workshop.email'] || '',
      slogan: settingsMap['workshop.slogan'] || undefined,
    },
    supplier: quoteSupplierFrom(settingsMap),
    currencyCode: resolveCurrencyCode(settingsMap['workshop.currencyCode']),
    currencyFormat: resolveCurrencyFormat(settingsMap['workshop.currencyFormat']),
    signer,
    // The mark comes off for the plans that paid to remove it.
    torqvoiceLogoDataUri: features.brandingRemoved ? undefined : await getTorqvoiceLogoDataUri(),
    dateFormat: settingsMap['workshop.dateFormat'] || undefined,
    timezone: printTimeZone(settingsMap),
    // The same fallback the invoice prints its distances with.
    unitSystem: settingsMap['workshop.unitSystem'] || 'imperial',
    template,
    customFields,
    recordCustomFields: await getRecordCustomFieldsForPrint(organizationId, quote),
    labels,
    locale,
    layoutConfig,
    conditionMap,
    inspectionResults,
  }
  return { quote, settingsMap, input }
}
