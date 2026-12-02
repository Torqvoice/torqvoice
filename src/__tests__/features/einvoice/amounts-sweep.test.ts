import { describe, expect, it } from 'vitest'
import {
  computeAmounts,
  type SourceDocument,
  type SourceLine,
} from '@/features/einvoice/Lib/amounts'
import { calculateTotals } from '@/lib/tax'
import { roundMoney } from '@/lib/money'

/**
 * The fixtures prove a handful of cases against the official validator. This
 * sweep proves the arithmetic on thousands of random invoices: every
 * equation the Peppol rules check exactly holds, and the total and VAT are
 * the ones Torqvoice prints. A seeded generator keeps failures repeatable.
 */

function random(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const TEXTS = { exempt: 'Exempt', notSubject: 'Not subject to VAT', discount: 'Discount' }
const cents = (v: number) => Math.round(v * 100)

function randomDocument(r: () => number): SourceDocument {
  const count = 1 + Math.floor(r() * 8)
  const lines: SourceLine[] = []
  for (let i = 0; i < count; i++) {
    const labor = r() < 0.4
    const quantity = labor
      ? Math.round(r() * 800) / 100
      : [1, 2, 4, 0.5, 2.5, 12, 1000][Math.floor(r() * 7)]
    const unitPrice = Math.round(r() * 300000) / 100 / (r() < 0.1 ? 1000 : 1)
    lines.push({
      kind: labor ? 'labor' : 'part',
      name: `Line ${i}`,
      quantity,
      total: roundMoney(quantity * unitPrice),
      taxable: r() > 0.2,
    })
  }
  const subtotal = roundMoney(lines.reduce((s, l) => s + l.total, 0))
  const discount = r() < 0.4 ? roundMoney(subtotal * r() * 0.3) : 0
  const rate = [25, 15, 12, 21, 0][Math.floor(r() * 5)]
  const inclusive = r() < 0.5
  const taxable = roundMoney(lines.filter((l) => l.taxable).reduce((s, l) => s + l.total, 0))
  const totals = calculateTotals({
    subtotal,
    discountAmount: discount,
    taxRate: rate,
    taxInclusive: inclusive,
    taxableSubtotal: rate > 0 ? taxable : null,
  })
  return {
    lines,
    subtotal,
    discountAmount: discount,
    taxRate: rate,
    taxInclusive: inclusive,
    taxComponents: null,
    totalAmount: totals.totalAmount,
    paid: 0,
    manuallyPaid: false,
  }
}

describe('e-invoice amounts on random invoices', () => {
  it('meet the Peppol arithmetic rules and keep the printed total and VAT', () => {
    const r = random(20270101)
    for (let n = 0; n < 2000; n++) {
      const doc = randomDocument(r)
      if (doc.subtotal <= 0) continue
      const a = computeAmounts(doc, { vatRegistered: true, untaxedCategory: 'E', texts: TEXTS })
      const printed = calculateTotals({
        subtotal: doc.subtotal,
        discountAmount: doc.discountAmount,
        taxRate: doc.taxRate,
        taxInclusive: doc.taxInclusive,
        taxableSubtotal:
          doc.taxRate > 0
            ? roundMoney(doc.lines.filter((l) => l.taxable).reduce((s, l) => s + l.total, 0))
            : null,
      })
      const where = `document ${n}: ${JSON.stringify(doc)}`

      // What the customer pays and the VAT they deduct are what the PDF says.
      expect(cents(a.totals.taxInclusive), where).toBe(cents(printed.totalAmount))
      expect(cents(a.totals.taxTotal), where).toBe(cents(printed.taxAmount))

      // BR-CO-10, 11, 13, 15, 16: the totals add up exactly.
      const lineSum = a.lines.reduce((s, l) => s + cents(l.netAmount), 0)
      expect(cents(a.totals.lineExtension), where).toBe(lineSum)
      expect(cents(a.totals.allowanceTotal), where).toBe(
        a.allowances.reduce((s, x) => s + cents(x.amount), 0)
      )
      expect(cents(a.totals.taxExclusive), where).toBe(lineSum - cents(a.totals.allowanceTotal))
      expect(cents(a.totals.taxInclusive), where).toBe(
        cents(a.totals.taxExclusive) + cents(a.totals.taxTotal)
      )
      expect(cents(a.totals.payable), where).toBe(
        cents(a.totals.taxInclusive) - cents(a.totals.prepaid)
      )

      for (const sub of a.taxSubtotals) {
        // BR-S-08, BR-E-08 …: a category's taxable amount is its lines less its discount, exactly.
        const lines = a.lines
          .filter((l) => l.category === sub.category)
          .reduce((s, l) => s + cents(l.netAmount), 0)
        const off = a.allowances
          .filter((x) => x.category === sub.category)
          .reduce((s, x) => s + cents(x.amount), 0)
        expect(cents(sub.taxableAmount), where).toBe(lines - off)
        // BR-S-09: its VAT within one unit of taxable × rate.
        if (sub.category === 'S') {
          expect(
            Math.abs(sub.taxAmount - sub.taxableAmount * ((sub.percent ?? 0) / 100)),
            where
          ).toBeLessThan(1)
        } else {
          expect(sub.taxAmount, where).toBe(0)
        }
      }
      for (const line of a.lines) {
        // PEPPOL-EN16931-R120: amount = quantity × price, within 0.02; BR-27: price never negative.
        expect(Math.abs(line.quantity * line.price - line.netAmount), where).toBeLessThanOrEqual(
          0.02
        )
        expect(line.price, where).toBeGreaterThanOrEqual(0)
      }
      for (const allowance of a.allowances) expect(allowance.amount, where).toBeGreaterThan(0)
    }
  })
})
