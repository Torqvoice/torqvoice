'use server'

import { withAuth } from '@/lib/with-auth'
import { getFeatures } from '@/lib/features'
import { canOpenAndEditSettings } from '@/lib/settings-access'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { isAiConfigured } from '@/features/integrations/Lib/ai'
import { visionCompletion } from '@/lib/ai'
import { getLocale } from 'next-intl/server'
import { localeNames, type Locale } from '@/i18n/config'
import { HSN_PATTERN, normalizeHsn, normalizeTsn, TSN_PATTERN } from '../Lib/typeKey'

/**
 * What a registration document can give us. Everything is optional: papers
 * differ by country, and a phone photo of a folded one rarely yields every
 * field.
 */
export interface VehicleDocumentScan {
  make?: string
  model?: string
  /** Year of first registration, the closest thing the papers state to a model year. */
  year?: number
  vin?: string
  licensePlate?: string
  color?: string
  /** One of the form's fuel options, already normalised. */
  fuelType?: string
  engineSize?: string
  /** German type approval key, fields 2.1 and 2.2 of a Zulassungsbescheinigung. */
  hsn?: string
  tsn?: string
  /** Registered keeper, for attaching the vehicle to a customer. */
  owner?: {
    name?: string
    address?: string
  }
}

/**
 * Whether this organization can scan at all. The vision call needs an AI
 * provider and key configured, and every caller of the form would otherwise
 * have to thread that down from its own server page.
 */
export async function isVehicleScanAvailable() {
  return withAuth(async ({ organizationId }) => isAiConfigured(organizationId), {
    requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.VEHICLES }],
  })
}

export interface VehicleScanAvailability {
  available: boolean
  /** Set when scanning is off: the plan leaves AI out, or no AI provider is set up. */
  reason: 'notInPlan' | 'notConfigured' | null
  /** Whether this person may open settings to change that, so the line may link there. */
  canEditSettings: boolean
}

/**
 * The same answer as `isVehicleScanAvailable`, plus why scanning is off and
 * whether this person could switch it on. A new name rather than a new shape
 * for the old one: a tab opened before the deploy still reads a boolean.
 */
export async function getVehicleScanAvailability() {
  return withAuth(
    async ({ organizationId, userId, role }): Promise<VehicleScanAvailability> => {
      const editor = await canOpenAndEditSettings(userId, role)
      if (await isAiConfigured(organizationId))
        return { available: true, reason: null, canEditSettings: editor }
      // A provider can only be connected on a plan with AI, so without one
      // the plan is the reason, not the missing key.
      const features = await getFeatures(organizationId)
      return {
        available: false,
        reason: features.ai ? 'notConfigured' : 'notInPlan',
        canEditSettings: editor,
      }
    },
    {
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.VEHICLES }],
    }
  )
}

function validHsn(value: string): string | undefined {
  const hsn = normalizeHsn(value)
  return HSN_PATTERN.test(hsn) ? hsn : undefined
}

function validTsn(value: string): string | undefined {
  const tsn = normalizeTsn(value)
  return TSN_PATTERN.test(tsn) ? tsn : undefined
}

const FUEL_TYPES = ['gasoline', 'diesel', 'electric', 'hybrid', 'two-stroke', 'other']

export async function aiAnalyzeVehicleDocument(
  imageDataUris: string | string[],
  includedAi?: boolean
) {
  return withAuth(
    async ({ organizationId }) => {
      const locale = (await getLocale()) as Locale
      const langName = localeNames[locale] || 'English'

      const uris = Array.isArray(imageDataUris) ? imageDataUris : [imageDataUris]
      const imageCount = uris.length

      const systemPrompt = `You are an expert at reading vehicle registration documents from any country: the EU registration certificate (Zulassungsbescheinigung Teil I, carte grise, libretto di circolazione, kentekenbewijs, vognkort), a US title or registration card, a UK V5C, and similar papers.

${imageCount > 1 ? `The ${imageCount} images show the same document, or its front and back. Combine information from all of them.` : ''}

EU certificates label their fields with harmonised codes. Read them as:
- A = registration number (license plate)
- B = date of first registration
- D.1 = make, D.2 = type/variant/version, D.3 = commercial description (model)
- E = vehicle identification number (VIN)
- P.1 = engine displacement, P.3 = fuel type
- R = colour
- C.1.1 = surname or business name of the keeper, C.1.2 = first name, C.1.3 = address

A German Zulassungsbescheinigung Teil I also carries national fields:
- 2.1 = HSN, the four-digit manufacturer key number
- 2.2 = TSN, the type key number: only its first three characters, not the variant and check digits after them

On documents without these codes, read the equivalent labelled fields.

Return ONLY valid JSON, no markdown fence, no commentary. Omit any field you cannot read with confidence, and never guess a VIN or plate from a partially legible one:
{
  "make": "manufacturer, e.g. Volkswagen",
  "model": "model name only, with the manufacturer name removed if it repeats, e.g. Golf",
  "year": 1999,
  "vin": "chassis number exactly as printed, uppercase",
  "licensePlate": "registration number exactly as printed",
  "color": "colour${locale !== 'en' ? ` (translated into ${langName})` : ''}",
  "fuelType": "one of: ${FUEL_TYPES.join(', ')}",
  "engineSize": "displacement with its unit as printed, e.g. 1338 cc",
  "hsn": "German documents only, field 2.1, e.g. 0603",
  "tsn": "German documents only, the first three characters of field 2.2, e.g. BFQ",
  "owner": { "name": "given name followed by surname, or the business name", "address": "street, postal code and city on one line" }
}

"year" is the year from the date of first registration (field B), as a number.
"fuelType" must be one of the listed values, translated from whatever the document says (Benzin/Essence/Bensin means gasoline, two-stroke only for outboard marine engines). Use "other" for anything that does not fit.
Leave "make", "model", "vin", "licensePlate" and the owner details in their original form. Do not translate them.`

      const userText =
        imageCount > 1
          ? `Read these ${imageCount} images of a vehicle registration document and extract the vehicle and keeper details.`
          : 'Read this vehicle registration document and extract the vehicle and keeper details.'

      const raw = await visionCompletion(
        organizationId,
        systemPrompt,
        userText,
        uris,
        includedAi === true
      )

      const cleaned = raw.replace(/^```json?\n?|\n?```$/g, '').trim()

      // A model that answers in prose ("I cannot read this image") would
      // otherwise surface as a parser error the workshop cannot act on.
      let parsed: VehicleDocumentScan
      try {
        parsed = JSON.parse(cleaned) as VehicleDocumentScan
      } catch {
        console.error('[aiAnalyzeVehicleDocument] unparseable response:', cleaned.slice(0, 500))
        throw new Error('Could not read the document. Try a sharper, straight-on photo.')
      }

      // The model returns free-form JSON, so sanity check anything the form
      // would otherwise take at face value.
      const year =
        typeof parsed.year === 'number' &&
        parsed.year >= 1885 &&
        parsed.year <= new Date().getFullYear() + 1
          ? parsed.year
          : undefined

      const fuelType =
        typeof parsed.fuelType === 'string' && FUEL_TYPES.includes(parsed.fuelType)
          ? parsed.fuelType
          : undefined

      const owner =
        parsed.owner?.name || parsed.owner?.address
          ? { name: parsed.owner?.name, address: parsed.owner?.address }
          : undefined

      const result: VehicleDocumentScan = {
        make: parsed.make,
        model: parsed.model,
        year,
        vin: parsed.vin?.toUpperCase().replace(/\s+/g, ''),
        licensePlate: parsed.licensePlate,
        color: parsed.color,
        fuelType,
        engineSize: parsed.engineSize,
        hsn: typeof parsed.hsn === 'string' ? validHsn(parsed.hsn) : undefined,
        tsn: typeof parsed.tsn === 'string' ? validTsn(parsed.tsn) : undefined,
        owner,
      }
      return result
    },
    {
      requiredPermissions: [
        { action: PermissionAction.CREATE, subject: PermissionSubject.VEHICLES },
      ],
    }
  )
}
