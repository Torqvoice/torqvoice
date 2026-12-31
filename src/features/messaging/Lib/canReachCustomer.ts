/**
 * Whether there is anywhere to send this customer a message.
 *
 * Taking a payment or changing a status offers to tell the customer. For one
 * with neither a phone number nor an email the offer was a dialog with every
 * choice greyed out and only "Skip" to press.
 */
export function canReachCustomer(
  customer: { phone?: string | null; email?: string | null } | null | undefined
): boolean {
  return Boolean(customer?.phone?.trim() || customer?.email?.trim())
}
