/**
 * The title and the strip with the number and dates share one line. A title
 * too wide for what the strip leaves (a cancelled invoice, a quote in
 * Russian, a title in two languages) printed over the invoice number.
 */
import { describe, expect, it } from 'vitest'
import { widthOf } from '@/features/invoice-designer/Pdf/measure'
import { buildInvoicePrintSpec } from '@/features/invoice-designer/Pdf/buildInvoicePrint'
import { loadPrintLabels } from '@/features/invoice-designer/Pdf/printLabels'
import type { Node } from '@/features/invoice-designer/Spec/documentSpec'
import { getDefaultInvoiceLayout } from '@/features/settings/Schema/invoiceLayoutSchema'
import type { InvoiceData } from '@/features/vehicles/Components/invoice-pdf/types'

const data = {
  id: 'svc_12345678',
  title: 'Brakes',
  status: 'completed',
  description: null,
  type: 'repair',
  serviceDate: new Date('2026-08-14T10:00:00Z'),
  invoiceDueDate: new Date('2026-08-28T10:00:00Z'),
  shopName: 'Testshop',
  techName: null,
  mileage: null,
  diagnosticNotes: null,
  invoiceNotes: null,
  subtotal: 100,
  taxRate: 0,
  taxAmount: 0,
  totalAmount: 100,
  cost: 0,
  invoiceNumber: 'INV-2026-0042',
  partItems: [],
  laborItems: [],
  vehicle: null,
  customer: { name: 'A', email: null, phone: null, address: null, company: null },
} as unknown as InvoiceData

type Text = Extract<Node, { kind: 'text' }>

const FULL_WIDTH = 595 - 2 * 40

/** The title strip of an invoice: the title's text node, and whether the strip is on its line. */
async function titleStrip(over: Partial<InvoiceData>, locale = 'en', second?: string) {
  const labels = await loadPrintLabels(locale, { 'workshop.documentSecondLocale': second ?? '' })
  const spec = buildInvoicePrintSpec({
    data: { ...data, customer: { ...data.customer!, customerNumber: 'C-0117' }, ...over },
    labels,
    locale,
    template: { layoutConfig: { ...getDefaultInvoiceLayout(), version: 3 } },
  })
  const content = spec.blocks.find((b) => b.id === 'document_title')!.content
  if (content.kind === 'stack') {
    return { title: content.children[0] as Text, beside: false, stripWidth: 0 }
  }
  if (content.kind !== 'row') throw new Error('no title strip')
  const strip = content.children[1].node as Extract<Node, { kind: 'row' }>
  const stripWidth = strip.children.reduce((sum, { node }) => {
    const cell = node as Extract<Node, { kind: 'stack' }>
    return (
      sum +
      10 +
      Math.max(...cell.children.map((t) => widthOf((t as Text).text, (t as Text).style, 9)))
    )
  }, 0)
  return { title: content.children[0].node as Text, beside: true, stripWidth }
}

const widthOfTitle = (title: Text) => widthOf(title.text, title.style, 9)

describe('the title beside the number and dates', () => {
  it('prints a cancelled invoice without covering its number', async () => {
    const { title, stripWidth } = await titleStrip({ status: 'cancelled' })
    expect(title.text).toBe('INVOICE (CANCELLED)')
    expect(widthOfTitle(title) + stripWidth).toBeLessThan(FULL_WIDTH)
  })

  it.each([
    ['ar', 'en'],
    ['de', undefined],
    ['fr', 'en'],
    ['pt-PT', 'de'],
  ])('keeps the title clear of the strip in %s with %s', async (locale, second) => {
    for (const status of ['completed', 'cancelled']) {
      const { title, beside, stripWidth } = await titleStrip({ status }, locale, second)
      if (beside) expect(widthOfTitle(title) + stripWidth).toBeLessThan(FULL_WIDTH)
      else expect(widthOfTitle(title)).toBeLessThanOrEqual(FULL_WIDTH + 1)
    }
  })

  it('leaves a title that fits at its size', async () => {
    const cancelled = await titleStrip({ status: 'cancelled' })
    const plain = await titleStrip({})
    expect(plain.beside).toBe(true)
    expect(plain.title.style?.fontSize).toBeGreaterThan(cancelled.title.style?.fontSize ?? 0)
  })
})
