/**
 * Helpers for service records now that a record's vehicle is optional
 * (parts-only / counter sales). One convention everywhere:
 * - the record's customer is the direct customer when set, else the
 *   vehicle's customer
 * - records without a vehicle live under /sales/<id> instead of the
 *   vehicle-scoped route
 */

/**
 * A job that has not been finished yet, by the app's own status values.
 *
 * Written with a hyphen, which is what the status select stores. Anything
 * filtering for "in_progress" silently matches nothing, and the symptom is a
 * picker that offers no open jobs rather than an error.
 *
 * Kept here so a feature adding a line to an existing job asks the same
 * question the work board does.
 */
export const OPEN_SERVICE_STATUSES = [
  'pending',
  'in-progress',
  'waiting-parts',
  'scheduled',
] as const

export function recordCustomer<C>(record: {
  customer?: C | null
  vehicle?: { customer?: C | null } | null
}): C | null {
  return record.customer ?? record.vehicle?.customer ?? null
}

/**
 * The jobs of a customer, as a query: the twin of `recordCustomer`.
 *
 * A job's own customer wins over the vehicle's owner. A job keeps its own once
 * the vehicle has been given a new owner (keepHistoryWithOwner), so asking the
 * vehicle alone would hand the seller's invoices to the buyer. Works for
 * whatever names both, so quotes and stored tyres are asked the same way.
 */
export function ofCustomer(customerId: string) {
  return { OR: [{ customerId }, { customerId: null, vehicle: { customerId } }] }
}

export function serviceRecordHref(record: {
  id: string
  vehicleId?: string | null
  vehicle?: { id: string } | null
}): string {
  const vehicleId = record.vehicleId ?? record.vehicle?.id ?? null
  return vehicleId ? `/vehicles/${vehicleId}/service/${record.id}` : `/sales/${record.id}`
}
