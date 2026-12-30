/**
 * A quote with two taxes (GST and QST) prints the total the workshop saved.
 * Each tax is rounded on its own, but the sheet worked the total out from one
 * combined rate, so about one quote in four was a cent off the screen and off
 * the sum of its own lines.
 */
import { describe, expect, it } from 'vitest'
import {
  buildQuotePrintSpec,
  type QuotePrintData,
} from '@/features/invoice-designer/Pdf/buildQuotePrint'
import { calculateTotals } from '@/lib/tax'
import { getDefaultInvoiceLayout } from '@/features/settings/Schema/invoiceLayoutSchema'

const TAXES = [
  { name: 'GST', rate: 5 },
  { name: 'QST', rate: 9.975 },
]

function quote(price: number, declined = 0): { data: QuotePrintData; total: number } {
  const saved = calculateTotals({
    subtotal: price,
    discountAmount: 0,
    taxRate: 14.975,
    taxInclusive: false,
    components: TAXES,
  })
  const line = (name: string, total: number, excluded = false) => ({
    partNumber: null,
    name,
    quantity: 1,
    unitPrice: total,
    total,
    excluded,
  })
  return {
    total: saved.totalAmount,
    data: {
      quoteNumber: 'QT-1',
      title: 'Tires',
      description: null,
      validUntil: null,
      createdAt: new Date('2026-08-14T10:00:00Z'),
      subtotal: price,
      taxRate: 14.975,
      taxAmount: saved.taxAmount,
      taxComponents: saved.components,
      discountType: null,
      discountValue: 0,
      discountAmount: 0,
      totalAmount: saved.totalAmount,
      partItems: [line('Tire', price), ...(declined ? [line('Wheel cap', declined, true)] : [])],
      laborItems: [],
      customer: null,
      vehicle: null,
    },
  }
}

/** The totals box as text, label to amount. */
function totals(data: QuotePrintData): Record<string, number> {
  const spec = buildQuotePrintSpec({
    data,
    currencyCode: 'CAD',
    layoutConfig: { ...getDefaultInvoiceLayout(), version: 3 },
  })
  const texts = [
    ...JSON.stringify(spec.blocks.find((b) => b.id === 'totals')).matchAll(/"text":"([^"]*)"/g),
  ].map((m) => m[1])
  const out: Record<string, number> = {}
  for (let i = 0; i + 1 < texts.length; i++) {
    if (texts[i + 1].startsWith('$')) out[texts[i]] = Number(texts[i + 1].replace(/[$,]/g, ''))
  }
  return out
}

describe('the printed quote with two taxes', () => {
  it.each([100.1, 249.9, 100.16, 1234.56, 380.25])('adds up at %s', (price) => {
    const { data, total } = quote(price)
    const printed = totals(data)
    expect(printed.Total).toBe(total)
    const sum = printed.Subtotal + printed['GST (5%)'] + printed['QST (9.975%)']
    expect(printed.Total).toBeCloseTo(sum, 5)
  })

  it('leaves a line the customer declined out of both taxes', () => {
    const { data, total } = quote(100.1, 50)
    expect(totals(data).Total).toBe(total)
  })
})
