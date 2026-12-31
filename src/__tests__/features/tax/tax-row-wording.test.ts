/**
 * The tax row of a document says the workshop's own word for its tax and
 * writes the rate the way the rest of the sheet writes numbers.
 */
import { describe, expect, it } from 'vitest'
import { buildInvoicePrintSpec } from '@/features/invoice-designer/Pdf/buildInvoicePrint'
import { buildQuotePrintSpec } from '@/features/invoice-designer/Pdf/buildQuotePrint'
import { loadPrintLabels } from '@/features/invoice-designer/Pdf/printLabels'
import { calculateTotals } from '@/lib/tax'

async function printed(options: {
  locale: string
  taxRate: number
  inclusive?: boolean
  taxLabel?: string
  discount?: number
}) {
  const { locale, taxRate, inclusive = false, taxLabel = '', discount = 0 } = options
  const totals = calculateTotals({
    subtotal: 1000,
    discountAmount: discount * 10,
    taxRate,
    taxInclusive: inclusive,
  })
  const data = {
    id: 'job',
    title: 'Brakes',
    description: null,
    type: 'repair',
    serviceDate: new Date('2026-08-14T10:00:00Z'),
    createdAt: new Date('2026-08-14T10:00:00Z'),
    validUntil: null,
    quoteNumber: 'QT-1',
    invoiceNumber: 'INV-1',
    subtotal: 1000,
    taxRate,
    taxInclusive: inclusive,
    ...totals,
    discountType: discount ? 'percentage' : null,
    discountValue: discount,
    discountAmount: discount * 10,
    cost: 0,
    partItems: [{ partNumber: null, name: 'Disc', quantity: 1, unitPrice: 1000, total: 1000 }],
    laborItems: [],
    customer: null,
    vehicle: null,
  }
  const settings = { 'workshop.taxLabel': taxLabel }
  const invoice = buildInvoicePrintSpec({
    data: data as never,
    invoiceSettings: { lineItemsInclTax: inclusive },
    labels: await loadPrintLabels(locale, settings),
    locale,
  })
  const quote = buildQuotePrintSpec({
    data: data as never,
    lineItemsInclTax: inclusive,
    labels: await loadPrintLabels(locale, settings, 'quote'),
    locale,
  })
  return [JSON.stringify(invoice), JSON.stringify(quote)]
}

describe('the tax row', () => {
  it('uses the workshop’s own tax name when prices have the tax in them', async () => {
    for (const text of await printed({
      locale: 'en',
      taxRate: 10,
      inclusive: true,
      taxLabel: 'GST',
    })) {
      expect(text).toContain('Includes GST (10%)')
      expect(text).not.toContain('Includes tax')
    }
  })

  it('keeps the language’s own word for a workshop that set none', async () => {
    for (const text of await printed({ locale: 'en', taxRate: 10, inclusive: true })) {
      expect(text).toContain('Includes tax (10%)')
    }
  })

  it('writes the tax rate and the discount with the decimal mark of the language', async () => {
    for (const text of await printed({ locale: 'fr', taxRate: 5.5, discount: 7.5 })) {
      expect(text).toContain('(5,5%)')
      expect(text).toContain('(7,5%)')
    }
    for (const text of await printed({ locale: 'en', taxRate: 5.5, discount: 7.5 })) {
      expect(text).toContain('(5.5%)')
      expect(text).toContain('(7.5%)')
    }
  })
})
