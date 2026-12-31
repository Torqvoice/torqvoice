/**
 * What an hour costs a customer: the rate agreed with them, or the workshop's
 * own when there is none. Zero is an agreed rate too (the workshop's own cars),
 * so only an empty one falls back.
 */
export function laborRateFor(
  customer: { laborRate?: number | null } | null | undefined,
  workshopRate: number
): number {
  return customer?.laborRate ?? workshopRate
}

/**
 * The rate a preset's line starts with. A preset is saved with the workshop's
 * rate filled in, so a line at that rate, or at none, is ordinary work and
 * takes the customer's. A line priced apart from it keeps its own.
 */
export function presetLineRate(
  item: { rate: number; pricingType?: string | null },
  rates: { customer: number; workshop: number }
): number {
  if (item.pricingType === 'service') return item.rate > 0 ? item.rate : 0
  return item.rate > 0 && item.rate !== rates.workshop ? item.rate : rates.customer
}
