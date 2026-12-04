import { documentTotals } from '@/features/settings/Lib/workshopTax'
import { roundMoney } from '@/lib/money'

/**
 * The discount that brings a job's total down to what the customer actually
 * paid, so the invoice can be settled for less than it said ("Accept less").
 *
 * The difference becomes a fixed discount rather than a payment that falls
 * short, so the tax follows it: the invoice, the tax report and the revenue
 * report all read the amount that was accepted. A fixed discount is in the
 * same terms as the lines, net in exclusive mode and gross in inclusive mode
 * (see src/lib/tax.ts), and the totals are worked out by documentTotals, the
 * same as every other path that totals a job, so nothing here has its own
 * idea of what the tax is.
 *
 * Inclusive mode hits the amount exactly, since the total is the subtotal
 * less the discount. Exclusive mode adds rounded tax to the discount's base,
 * so the discount is searched for to the cent: the one whose total is the
 * amount accepted, or failing that (a cent the tax rounding skips over) the
 * one closest to it. `totalAmount` is what the invoice then says, and what
 * the payment settles.
 *
 * Null when the amount cannot be reached: nothing to discount, or more than
 * the job comes to with no discount at all.
 */
export function acceptLessTotals(args: {
  /** The job's lines added up, in the same terms as the stored subtotal. */
  subtotal: number
  /** The taxable lines added up; null or equal to subtotal when all are taxed. */
  taxableSubtotal: number | null
  taxRate: number
  taxInclusive: boolean
  taxComponents: unknown
  /** The total the invoice is to come to. */
  accepted: number
}) {
  const subtotal = roundMoney(args.subtotal)
  const target = roundMoney(args.accepted)
  if (subtotal <= 0 || target <= 0) return null

  const totalsFor = (discountAmount: number) => ({
    discountAmount,
    ...documentTotals({
      subtotal,
      discountAmount,
      taxRate: args.taxRate,
      taxInclusive: args.taxInclusive,
      taxComponents: args.taxComponents,
      taxableSubtotal: args.taxableSubtotal,
    }),
  })

  if (target > totalsFor(0).totalAmount) return null

  // The total falls as the discount grows, so the smallest discount (in
  // cents) that brings it to the target or under is found by halving.
  let low = 0
  let high = Math.round(subtotal * 100)
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (totalsFor(mid / 100).totalAmount <= target) high = mid
    else low = mid + 1
  }
  const at = totalsFor(low / 100)
  if (at.totalAmount === target || low === 0) return at
  // One cent less discount leaves the total just above the target: take
  // whichever of the two is nearer, the lower one on a tie.
  const above = totalsFor((low - 1) / 100)
  return above.totalAmount - target < target - at.totalAmount ? above : at
}
