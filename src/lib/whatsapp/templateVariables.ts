import 'server-only'
import { db } from '@/lib/db'
import { TYPED_VEHICLE_SELECT, typedVehicleAsSaved } from '@/features/quotes/Lib/typedVehicle'
import type { TemplateToken } from '@/features/whatsapp/Schema/templateTokens'

export type { TemplateToken }

/**
 * What a workshop can put in the blanks of an approved template.
 *
 * A template is fixed text with numbered placeholders, approved once and then
 * unchangeable, so the interesting question is which of our data fills which
 * blank. The workshop lists the values in the order its own template expects
 * them, because only they know what they had approved.
 *
 * An approved template reading
 *
 *   Hallo {{1}}, Ihr {{2}} ist fertig. {{3}}
 *
 * is filled by the list `customer, vehicle, message`.
 */

export interface TemplateContext {
  organizationId: string
  customerId?: string
  /** What the mechanic typed, for the token that carries it. */
  body?: string
  /**
   * The signed token naming an attached photo. Templates hold the URL prefix
   * themselves, because providers reject a media field that is only a variable.
   */
  mediaToken?: string
  relatedEntityType?: string
  relatedEntityId?: string
  /** The vehicle itself, for a sender that knows it, such as a scheduled message. */
  vehicleId?: string
}

const VEHICLE = { make: true, model: true, year: true, licensePlate: true } as const

/** The car a message is about: named outright, or the one its document is for. */
async function vehicleFor(context: TemplateContext) {
  const { organizationId, vehicleId } = context
  if (vehicleId) {
    return db.vehicle.findFirst({ where: { id: vehicleId, organizationId }, select: VEHICLE })
  }
  if (!context.relatedEntityId) return null
  const where = { id: context.relatedEntityId, organizationId }
  const select = { vehicle: { select: VEHICLE } }
  switch (context.relatedEntityType) {
    // An invoice is the job it bills.
    case 'ServiceRecord':
    case 'invoice':
      return (await db.serviceRecord.findFirst({ where, select }))?.vehicle ?? null
    case 'quote': {
      const quote = await db.quote.findFirst({
        where,
        select: { ...select, ...TYPED_VEHICLE_SELECT },
      })
      return quote && (quote.vehicle ?? typedVehicleAsSaved(quote))
    }
    case 'inspection':
      return (await db.inspection.findFirst({ where, select }))?.vehicle ?? null
    default:
      return null
  }
}

/**
 * Fills the listed tokens, in order.
 *
 * Only what the tokens ask for is looked up, and a blank is never left empty:
 * WhatsApp rejects a template parameter that is an empty string, so a missing
 * value becomes a dash rather than a failed send. It rejects one with a line
 * break, a tab or a run of spaces in it as well, so each becomes one space.
 */
export async function resolveTemplateVariables(
  tokens: TemplateToken[],
  context: TemplateContext
): Promise<string[]> {
  if (tokens.length === 0) return []

  const needs = new Set(tokens)
  const values: Partial<Record<TemplateToken, string>> = {}

  if (needs.has('message') && context.body) values.message = context.body
  if (needs.has('photo') && context.mediaToken) values.photo = context.mediaToken

  if ((needs.has('customer') || needs.has('vehicle') || needs.has('plate')) && context.customerId) {
    const customer = await db.customer.findFirst({
      where: { id: context.customerId, organizationId: context.organizationId },
      select: { name: true },
    })
    if (customer) values.customer = customer.name
  }

  if (needs.has('vehicle') || needs.has('plate')) {
    const vehicle = await vehicleFor(context)
    if (vehicle) {
      values.vehicle = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ')
      if (vehicle.licensePlate) values.plate = vehicle.licensePlate
    }
  }

  if (needs.has('workshop')) {
    const organization = await db.organization.findUnique({
      where: { id: context.organizationId },
      select: { name: true },
    })
    if (organization) values.workshop = organization.name
  }

  return tokens.map((token) => values[token]?.replace(/\s+/g, ' ').trim() || '-')
}
