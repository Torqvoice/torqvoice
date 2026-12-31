// @vitest-environment node
/**
 * The parts, labor and combined tables with values wider than their columns.
 *
 * The columns were sized for an ordinary amount and a short part number, so
 * an amount in the millions or a manufacturer's part number printed across
 * the column beside it and neither could be read.
 */
import React from 'react'
import { type DocumentProps, renderToBuffer } from '@react-pdf/renderer'
import { extractTextItems, getDocumentProxy } from 'unpdf'
import { describe, expect, it } from 'vitest'
import '@/features/vehicles/Components/invoice-pdf/fonts'
import { buildInvoicePrintSpec } from '@/features/invoice-designer/Pdf/buildInvoicePrint'
import {
  getDefaultInvoiceLayout,
  type InvoiceLayoutConfig,
} from '@/features/settings/Schema/invoiceLayoutSchema'
import { InvoicePDF } from '@/features/vehicles/Components/invoice-pdf/InvoicePDF'
import type { InvoiceData } from '@/features/vehicles/Components/invoice-pdf/types'

const part = (over: Partial<InvoiceData['partItems'][number]>) => ({
  partNumber: 'BD-1042',
  name: 'Brake disc',
  quantity: 2,
  unitPrice: 100,
  total: 200,
  ...over,
})

function invoice(partItems: InvoiceData['partItems'], over: Partial<InvoiceData> = {}) {
  const total = partItems.reduce((sum, p) => sum + p.total, 0)
  return {
    id: 'svc_12345678',
    title: 'Brakes',
    description: null,
    type: 'repair',
    serviceDate: new Date('2026-08-14T10:00:00Z'),
    shopName: 'Testshop',
    techName: null,
    mileage: null,
    diagnosticNotes: null,
    invoiceNotes: null,
    subtotal: total,
    taxRate: 0,
    taxAmount: 0,
    totalAmount: total,
    cost: 0,
    invoiceNumber: 'INV-1',
    partItems,
    laborItems: [],
    vehicle: null,
    customer: null,
    ...over,
  } as InvoiceData
}

/** The designer's default sheet, with the combined list in place of the parts and labor tables. */
function layout(combined = false): InvoiceLayoutConfig {
  const base = getDefaultInvoiceLayout()
  return {
    ...base,
    version: 3,
    sections: base.sections.map((s) =>
      s.id === 'items_table'
        ? { ...s, visible: combined }
        : s.id === 'parts_table' || s.id === 'labor_table'
          ? { ...s, visible: !combined }
          : s
    ),
  } as InvoiceLayoutConfig
}

/** Every run of text on the first page with where it starts and ends, in points. */
async function textOf(data: InvoiceData, currencyCode = 'USD', combined = false) {
  const buffer = await renderToBuffer(
    (
      <InvoicePDF
        data={data}
        invoiceSettings={{ currencyCode }}
        template={{ layoutConfig: layout(combined) }}
      />
    ) as React.ReactElement<DocumentProps>
  )
  const pdf = await getDocumentProxy(new Uint8Array(buffer))
  const { items } = await extractTextItems(pdf)
  return items[0]
    .filter((item) => item.str.trim())
    .map((item) => ({
      str: item.str,
      x: item.x,
      y: item.y,
      right: item.x + item.width,
    }))
}

/** Pairs of texts on the same line that print over each other, or run into each other. */
function collisions(items: Awaited<ReturnType<typeof textOf>>) {
  return items.flatMap((a) =>
    items
      .filter((b) => b !== a && Math.abs(b.y - a.y) < 2 && b.x > a.x && b.x < a.right - 0.5)
      .map((b) => `${a.str} | ${b.str}`)
  )
}

describe('a table of lines with values wider than their columns', () => {
  it('prints amounts in the millions beside each other', async () => {
    const data = invoice([part({ quantity: 12, unitPrice: 12345678.9, total: 148148146.8 })], {
      laborItems: [
        { description: 'Engine swap', hours: 1234.75, rate: 98765.43, total: 121950614.69 },
      ],
    })
    expect(collisions(await textOf(data, 'IDR'))).toEqual([])
    expect(collisions(await textOf(data, 'IDR', true))).toEqual([])
  })

  it('prints a long part number clear of the description', async () => {
    const number = '1K0-615-301-AA-ORIGINAL-LEFT-FRONT'
    const items = await textOf(invoice([part({ partNumber: number, name: 'Brake disc' })]))
    expect(collisions(items)).toEqual([])
    const description = items.find((item) => item.str.startsWith('Brake disc'))
    const end = description?.x ?? 0
    const pieces = items.filter((item) => item.x < end)
    // Whole, in its own column, with no hyphen added.
    expect(pieces.map((piece) => piece.str.replace(/\s/g, '')).join('')).toContain(number)
    expect(pieces.find((piece) => piece.str.startsWith('1K0'))?.right).toBeLessThan(end)
  })

  it('keeps a part number that a little more room holds on one line', async () => {
    const items = await textOf(invoice([part({ partNumber: '1K0-615-301-AA-R' })]))
    expect(collisions(items)).toEqual([])
    expect(items.some((item) => item.str.includes('1K0-615-301-AA-R'))).toBe(true)
  })

  it('leaves the columns as they are when everything fits', () => {
    const spec = buildInvoicePrintSpec({
      data: invoice([part({})]),
      invoiceSettings: { currencyCode: 'NOK' },
      template: { layoutConfig: layout() },
    })
    const json = JSON.stringify(spec.blocks.find((b) => b.id === 'parts_table'))
    const widths = [...json.matchAll(/"width":("flex"|\d+)/g)].map((m) => JSON.parse(m[1]))
    expect(widths).toEqual([76, 'flex', 50, 74, 74])
    expect(json).not.toContain('breakWordsAt')
  })
})

describe('the combined list of parts and labor', () => {
  it('says the unit once, apart from the quantity', async () => {
    const items = await textOf(
      invoice([part({ name: 'Engine oil', quantity: 4.5, unit: 'l' })], {
        laborItems: [{ description: 'Oil change', hours: 1.5, rate: 100, total: 150 }],
      }),
      'USD',
      true
    )
    const line = (start: string) =>
      items
        .filter((item) => item.str.startsWith(start))
        .map((item) => item.str.trim())
        .join(' ')
    // Read back as a customer reads it: "4.5 l", not "4.5 l l", and "1.5 hrs", not "1.5hrs".
    expect(line('4.5')).toBe('4.5 l')
    expect(line('1.5')).toBe('1.5 hrs')
  })
})
