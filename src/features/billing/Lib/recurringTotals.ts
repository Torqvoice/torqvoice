import { lineTotal } from '@/features/inventory/Lib/partPricing'
import { documentTotals } from '@/features/settings/Lib/workshopTax'
import { roundMoney } from '@/lib/money'
import { recurringTaxableSubtotal, type TaxApplies } from '@/lib/taxable-lines'

/**
 * What the next invoice from a template comes to.
 *
 * The list shows it and the hourly run bills it, so both ask here. Each line
 * is held to the cent first, as it is stored on the job and printed: added up
 * unrounded, two lines of 49.98 made an invoice of 99.95.
 */
export function recurringTotals(
  template: {
    cost: number
    taxRate: number
    taxInclusive: boolean
    taxComponents?: unknown
    /** The customer billed, whose exemption stands above the template's rate. */
    vehicle?: { customer?: { taxExempt?: boolean } | null } | null
    templateParts: { quantity: number; unitPrice: number }[]
    templateLabor: { hours: number; rate: number; pricingType?: string | null }[]
  },
  taxApplies: TaxApplies
) {
  const parts = template.templateParts.reduce((s, p) => s + lineTotal(p.quantity, p.unitPrice), 0)
  const labor = template.templateLabor.reduce((s, l) => s + lineTotal(l.hours, l.rate), 0)
  // An exempt customer's new invoices carry no tax, as the customer form says,
  // whether they were made exempt before the template or after it.
  const exempt = template.vehicle?.customer?.taxExempt ?? false
  const taxRate = exempt ? 0 : template.taxRate
  const subtotal = roundMoney(roundMoney(template.cost) + parts + labor)
  return {
    subtotal,
    taxRate,
    ...documentTotals({
      subtotal,
      discountAmount: 0,
      taxRate,
      taxInclusive: template.taxInclusive,
      taxComponents: exempt ? null : template.taxComponents,
      // A template's lines carry no tax choice of their own, so each
      // invoice follows the workshop's rule on the day.
      taxableSubtotal: recurringTaxableSubtotal(template, taxApplies),
    }),
  }
}
