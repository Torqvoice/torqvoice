/**
 * "Accept less": a customer invoiced 1800 who paid 1700. The difference
 * becomes a discount, so the invoice's total is what was paid and its tax is
 * charged on that, whichever way the workshop enters its prices.
 */
import { describe, expect, it } from 'vitest'
import { acceptLessTotals } from '@/features/payments/Lib/acceptLess'
import { calculateTotals } from '@/lib/tax'

describe('settling an 1800 invoice for 1700 at 25% tax', () => {
  it('takes a net discount off a tax-exclusive invoice and charges the tax on what is left', () => {
    // Lines of 1440 net, 360 tax on top: 1800.
    const totals = acceptLessTotals({
      subtotal: 1440,
      taxableSubtotal: null,
      taxRate: 25,
      taxInclusive: false,
      taxComponents: null,
      accepted: 1700,
    })
    expect(totals).toMatchObject({ discountAmount: 80, taxAmount: 340, totalAmount: 1700 })
  })

  it('takes a gross discount off a tax-inclusive invoice and backs the tax out of what is left', () => {
    // Lines of 1800 with the tax in them.
    const totals = acceptLessTotals({
      subtotal: 1800,
      taxableSubtotal: null,
      taxRate: 25,
      taxInclusive: true,
      taxComponents: null,
      accepted: 1700,
    })
    expect(totals).toMatchObject({ discountAmount: 100, taxAmount: 340, totalAmount: 1700 })
  })
})

describe('the total comes to the amount accepted', () => {
  const cases = [
    { taxInclusive: false, taxRate: 25 },
    { taxInclusive: true, taxRate: 25 },
    { taxInclusive: false, taxRate: 21 },
    { taxInclusive: false, taxRate: 8.875 },
    { taxInclusive: true, taxRate: 15 },
    { taxInclusive: false, taxRate: 0 },
  ]
  it.each(cases)('to the cent, for every amount, %o', ({ taxInclusive, taxRate }) => {
    const subtotal = 987.65
    const full = calculateTotals({ subtotal, discountAmount: 0, taxRate, taxInclusive }).totalAmount
    for (let cents = 1; cents < Math.round(full * 100); cents += 997) {
      const accepted = cents / 100
      const totals = acceptLessTotals({
        subtotal,
        taxableSubtotal: null,
        taxRate,
        taxInclusive,
        taxComponents: null,
        accepted,
      })
      expect(totals).not.toBeNull()
      // A cent the tax rounding skips over is the only way to miss it.
      expect(Math.abs((totals?.totalAmount ?? 0) - accepted)).toBeLessThanOrEqual(0.01)
      // And what is stored adds up the way every other total does.
      const again = calculateTotals({
        subtotal,
        discountAmount: totals?.discountAmount ?? 0,
        taxRate,
        taxInclusive,
      })
      expect(again.totalAmount).toBe(totals?.totalAmount)
      expect(again.taxAmount).toBe(totals?.taxAmount)
    }
  })

  it('charges the tax on the taxed lines alone when some lines are untaxed', () => {
    // 1000 net, of which 600 taxed at 25%: 1150. Accept 1035, 90% of it.
    const totals = acceptLessTotals({
      subtotal: 1000,
      taxableSubtotal: 600,
      taxRate: 25,
      taxInclusive: false,
      taxComponents: null,
      accepted: 1035,
    })
    expect(totals).toMatchObject({ discountAmount: 100, taxAmount: 135, totalAmount: 1035 })
  })

  it('splits the tax across its components', () => {
    // Québec: GST 5% and QST 9.975% on 1000 net is 1149.75.
    const totals = acceptLessTotals({
      subtotal: 1000,
      taxableSubtotal: null,
      taxRate: 14.975,
      taxInclusive: false,
      taxComponents: [
        { name: 'GST', rate: 5 },
        { name: 'QST', rate: 9.975 },
      ],
      accepted: 1034.78,
    })
    expect(totals?.totalAmount).toBe(1034.78)
    expect(totals?.discountAmount).toBe(100)
    const parts = (totals?.taxComponents ?? []).map((c) => c.amount)
    expect(parts).toEqual([45, 89.78])
  })

  it('cannot reach more than the job comes to undiscounted, or nothing', () => {
    const base = { subtotal: 100, taxableSubtotal: null, taxRate: 25, taxComponents: null }
    expect(acceptLessTotals({ ...base, taxInclusive: false, accepted: 125.01 })).toBeNull()
    expect(acceptLessTotals({ ...base, taxInclusive: false, accepted: 0 })).toBeNull()
    expect(acceptLessTotals({ ...base, subtotal: 0, taxInclusive: false, accepted: 1 })).toBeNull()
  })
})
