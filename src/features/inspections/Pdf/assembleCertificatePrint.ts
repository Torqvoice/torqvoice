import 'server-only'

import { db } from '@/lib/db'
import { printTimeZone } from '@/lib/timezone'
import { getFeatures } from '@/lib/features'
import { getTorqvoiceLogoDataUri } from '@/lib/torqvoice-branding'
import type { DesignSource } from '@/features/invoice-designer/Lib/designSource'
import { certificateSignatureDataUri } from '@/features/signatures/Lib/memberSignature.server'
import type { MarkTypeRow } from '@/features/condition-map/Lib/markTypes'
import {
  conditionMapLabelsFor,
  loadVehicleConditionMarks,
} from '@/features/condition-map/Lib/loadMarks.server'
import { gateTypeKey, typeKeyEnabledIn } from '@/features/vehicles/Lib/typeKeySetting'
import { fleetNumberEnabledIn, gateFleetNumber } from '@/features/vehicles/Lib/fleetNumberSetting'
import { inspectionCustomer } from '@/features/inspections/Lib/inspectionOwner.server'
import type { CertificatePrintInput } from './buildCertificatePrint'
import { certificateDesignSource, loadCertificateLabels } from './certificateDesign'

/**
 * An inspection as the certificate builder takes it, without what only a file
 * adds (the logo's bytes, the embedded photos, the appended documents). The
 * PDF and the designer showing a real certificate both start from here.
 */

/** The catalogue rows an inspection froze at completion, or nothing for one completed before that. */
function frozenMarkTypes(value: unknown): MarkTypeRow[] | null {
  return Array.isArray(value) ? (value as MarkTypeRow[]) : null
}

async function loadInspection(
  inspectionId: string,
  organizationId: string,
  audience: 'workshop' | 'customer'
) {
  const customerSelect =
    audience === 'workshop'
      ? { name: true, email: true, phone: true, address: true, company: true }
      : { name: true }
  const inspection = await db.inspection.findFirst({
    where: { id: inspectionId, organizationId },
    include: {
      vehicle: {
        select: {
          id: true,
          bodyType: true,
          make: true,
          model: true,
          year: true,
          vin: true,
          hsn: true,
          tsn: true,
          licensePlate: true,
          // Taken away again below for a workshop that has the field off.
          fleetNumber: true,
          mileage: true,
          customer: { select: customerSelect },
        },
      },
      template: { select: { name: true, severityScale: true, country: true } },
      technician: { select: { name: true } },
      items: { orderBy: { sortOrder: 'asc' } },
      attachments: { where: { includeInReport: true }, orderBy: { createdAt: 'asc' } },
    },
  })
  if (!inspection) return null
  const customer = await inspectionCustomer(
    organizationId,
    inspection,
    inspection.vehicle.customer,
    customerSelect
  )
  return { ...inspection, vehicle: { ...inspection.vehicle, customer } }
}

export interface CertificatePrintAssembly {
  inspection: NonNullable<Awaited<ReturnType<typeof loadInspection>>>
  settingsMap: Record<string, string>
  /** What it prints from, or null for the built-in sheet; see certificateDesignSource. */
  source: DesignSource | null
  input: CertificatePrintInput
}

export async function assembleCertificatePrint({
  inspectionId,
  organizationId,
  locale,
  audience,
  designedOnly = false,
}: {
  inspectionId: string
  organizationId: string
  locale: string
  /** The customer's copy carries only the name needed to say whose car it is. */
  audience: 'workshop' | 'customer'
  /** Nothing more is read, and null returned, for an inspection that prints the built-in sheet. */
  designedOnly?: boolean
}): Promise<CertificatePrintAssembly | null> {
  const [inspection, settings, org] = await Promise.all([
    loadInspection(inspectionId, organizationId, audience),
    db.appSetting.findMany({ where: { organizationId } }),
    db.organization.findUnique({ where: { id: organizationId }, select: { name: true } }),
  ])
  if (!inspection) return null

  const settingsMap: Record<string, string> = {}
  for (const row of settings) settingsMap[row.key] = row.value

  const source = await certificateDesignSource(organizationId, inspection, settingsMap)
  if (designedOnly && !source) return null
  const labels = await loadCertificateLabels(locale, settingsMap)

  const hasMap = inspection.items.some((item) => item.inputType === 'condition_map')
  const [features, signatureDataUri, conditionMarks, conditionMapLabels] = await Promise.all([
    getFeatures(organizationId),
    certificateSignatureDataUri(organizationId, inspection),
    hasMap ? loadVehicleConditionMarks(organizationId, inspection.vehicle.id) : [],
    // The kinds as they were at completion; a rename later leaves the
    // certificate as it was issued.
    hasMap
      ? conditionMapLabelsFor(organizationId, locale, frozenMarkTypes(inspection.markTypesSnapshot))
      : undefined,
  ])

  const input: CertificatePrintInput = {
    data: {
      ...inspection,
      // The type key and the fleet number each only for a workshop that uses
      // it; the design then decides whether the fleet number prints.
      vehicle: gateFleetNumber(
        gateTypeKey(inspection.vehicle, typeKeyEnabledIn(settingsMap)),
        fleetNumberEnabledIn(settingsMap, features)
      ),
    },
    workshop: {
      name: org?.name || '',
      address: settingsMap['workshop.address'] || '',
      phone: settingsMap['workshop.phone'] || '',
      email: settingsMap['workshop.email'] || '',
      slogan: settingsMap['workshop.slogan'] || undefined,
    },
    labels,
    locale,
    signatureDataUri,
    torqvoiceLogoDataUri: features.brandingRemoved ? undefined : await getTorqvoiceLogoDataUri(),
    dateFormat: settingsMap['workshop.dateFormat'] || undefined,
    timezone: printTimeZone(settingsMap),
    conditionMarks,
    bodyType: inspection.vehicle.bodyType,
    conditionMapLabels,
  }
  return { inspection, settingsMap, source, input }
}
