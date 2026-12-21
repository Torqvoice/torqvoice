/**
 * What a supplier's invoice becomes after the AI has copied it: the net cost
 * of one part, whatever way the supplier prints prices and discounts, and a
 * mark on every line whose own figures do not agree.
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_INVOICE_LINES,
  parseInvoiceAnswer,
  partNumberKey,
  readAmount,
  receivedInvoiceNote,
  scanInvoice,
} from '@/features/inventory/Lib/supplierInvoice'
import { jobLinesFromInvoice } from '@/features/inventory/Lib/invoiceJobLines'

const LINE = {
  partNumber: 'OF-1001',
  barcode: null,
  name: 'Oil filter',
  quantity: 2,
  unit: null,
  unitPrice: 50,
  discountPercent: null,
  lineTotal: 100,
  taxPercent: null,
  charge: false,
}

function read(invoice: Record<string, unknown>) {
  const parsed = parseInvoiceAnswer(
    JSON.stringify({ supplier: 'Parts Co', invoiceNumber: '1', lines: [LINE], ...invoice })
  )
  if (!parsed) throw new Error('not read')
  return parsed
}
const scanLine = (line: Record<string, unknown>, invoice: Record<string, unknown> = {}) =>
  scanInvoice(read({ ...invoice, lines: [{ ...LINE, ...line }] })).lines[0]

describe('readAmount', () => {
  it.each([
    [12.5, 12.5],
    ['12.50', 12.5],
    ['12,50', 12.5],
    ['1.234,50', 1234.5],
    ['1,234.50', 1234.5],
    ['1 234,50 kr', 1234.5],
    ['1,234,567', 1234567],
    ['-40,00', -40],
    ['', null],
    ['n/a', null],
    [null, null],
    [Number.NaN, null],
  ])('reads %j as %j', (printed, value) => {
    expect(readAmount(printed)).toBe(value)
  })
})

describe('the answer', () => {
  it('is read out of a markdown fence', () => {
    expect(parseInvoiceAnswer('```json\n{"supplier":"Parts Co","lines":[]}\n```')?.supplier).toBe(
      'Parts Co'
    )
  })

  it('is kept when the model leaves a field out', () => {
    const answer = parseInvoiceAnswer('{"lines":[{"name":"Oil filter","lineTotal":100}]}')
    expect(answer).toMatchObject({ supplier: '', netTotal: null })
    expect(answer?.lines[0]).toMatchObject({ name: 'Oil filter', partNumber: '', unitPrice: null })
  })

  it.each(['', 'I cannot read this', '{"supplier": "Par'])('is refused when it is %j', (raw) => {
    expect(parseInvoiceAnswer(raw)).toBeNull()
  })
})

describe('the cost of one part', () => {
  it('is the line total over the quantity', () => {
    expect(scanLine({})).toMatchObject({ quantity: 2, netUnitCost: 50, needsCheck: false })
  })

  it('has the discount taken off, printed before or after it', () => {
    const before = scanLine({ unitPrice: 50, discountPercent: 20, lineTotal: 80 })
    const after = scanLine({ unitPrice: 40, discountPercent: 20, lineTotal: 80 })
    expect(before).toMatchObject({ netUnitCost: 40, needsCheck: false })
    expect(after).toMatchObject({ netUnitCost: 40, needsCheck: false })
  })

  it('has the discount taken off when there is no line total', () => {
    expect(scanLine({ discountPercent: 20, lineTotal: null })).toMatchObject({
      netUnitCost: 40,
      needsCheck: false,
    })
  })

  it('has the tax on the line taken out of a price that includes it', () => {
    const line = scanLine(
      { unitPrice: 62.5, lineTotal: 125, taxPercent: 25 },
      { pricesIncludeTax: true }
    )
    expect(line).toMatchObject({ netUnitCost: 50, needsCheck: false })
  })

  it("uses the invoice's own tax when the line prints no rate", () => {
    const line = scanLine(
      { unitPrice: 62.5, lineTotal: 125 },
      { pricesIncludeTax: true, total: 125, taxTotal: 25 }
    )
    expect(line).toMatchObject({ netUnitCost: 50, needsCheck: false })
  })
})

describe('a line that needs a person', () => {
  it.each([
    ['does not add up', { quantity: 7 }],
    ['has no quantity', { quantity: null }],
    ['has no price', { unitPrice: null, lineTotal: null }],
    ['has no name', { name: null }],
  ])('is marked when it %s', (_, line) => {
    expect(scanLine(line).needsCheck).toBe(true)
  })

  it('is marked when tax is in the price and no rate is printed', () => {
    expect(scanLine({}, { pricesIncludeTax: true }).needsCheck).toBe(true)
  })

  it('is marked when its tax is only known as the average over several lines', () => {
    // 20% and 5%: taking 12.5% off both gives neither its net cost of 100.
    const scanned = scanInvoice(
      read({
        pricesIncludeTax: true,
        netTotal: 200,
        taxTotal: 25,
        lines: [
          { ...LINE, quantity: 1, unitPrice: 120, lineTotal: 120 },
          { ...LINE, quantity: 1, unitPrice: 105, lineTotal: 105 },
        ],
      })
    )
    expect(scanned.lines.map((line) => line.needsCheck)).toEqual([true, true])
  })

  it('is not marked for the rounding of a cheap part bought by the hundred', () => {
    expect(scanLine({ quantity: 100, unitPrice: 0.13, lineTotal: 12.6 }).needsCheck).toBe(false)
  })
})

describe('the invoice', () => {
  it('says when a line is missing from the printed total', () => {
    expect(scanInvoice(read({ netTotal: 100 })).totalsMatch).toBe(true)
    expect(scanInvoice(read({ netTotal: 180 })).totalsMatch).toBe(false)
    expect(scanInvoice(read({ total: 125, taxTotal: 25 })).totalsMatch).toBe(true)
    expect(scanInvoice(read({})).totalsMatch).toBe(true)
  })

  it('takes a returned part off the total and marks it', () => {
    const scanned = scanInvoice(
      read({
        netTotal: 50,
        lines: [LINE, { ...LINE, quantity: -1, lineTotal: -50 }],
      })
    )
    expect(scanned.lines.map((line) => line.returned)).toEqual([false, true])
    expect(scanned.lines[1].quantity).toBe(1)
    expect(scanned.totalsMatch).toBe(true)
  })

  it('never matches freight to a stocked part', () => {
    const stock = { id: 'p1', name: 'Filter', category: null, unit: null, trackStock: true }
    const scanned = scanInvoice(
      read({ lines: [LINE, { ...LINE, name: 'Freight', charge: true }] }),
      () => stock
    )
    expect(scanned.lines.map((line) => line.stock)).toEqual([stock, null])
  })

  it('keeps a currency only when it is a code', () => {
    expect(scanInvoice(read({ currency: 'eur' })).currency).toBe('EUR')
    expect(scanInvoice(read({ currency: 'kroner' })).currency).toBe('')
  })

  it('stops at the most lines a review can hold', () => {
    const lines = Array.from({ length: MAX_INVOICE_LINES + 5 }, () => LINE)
    const scanned = scanInvoice(read({ lines }))
    expect(scanned.lines).toHaveLength(MAX_INVOICE_LINES)
    expect(scanned.incomplete).toBe(true)
    expect(scanInvoice(read({})).incomplete).toBe(false)
  })

  it('keeps the finished lines of an answer that was cut off, and says so', () => {
    const whole = JSON.stringify({ supplier: 'Parts Co', lines: [LINE, LINE, LINE] })
    const cut = parseInvoiceAnswer(whole.slice(0, whole.lastIndexOf('"unitPrice"')))
    if (!cut) throw new Error('not read')
    expect(scanInvoice(cut)).toMatchObject({ supplier: 'Parts Co', incomplete: true })
    expect(cut.lines).toHaveLength(2)
  })
})

describe('partNumberKey', () => {
  it('is the same however the supplier spaces the number', () => {
    expect(partNumberKey('06A 115 561 B')).toBe(partNumberKey('06a-115.561b'))
  })
  it('is empty for a number too short to mean one part', () => {
    expect(partNumberKey('10-1')).toBe('')
    expect(partNumberKey(null)).toBe('')
  })
})

it('names a received invoice by its number first', () => {
  expect(receivedInvoiceNote(' 4711 ', 'Parts Co')).toBe('4711 · Parts Co')
  expect(receivedInvoiceNote('', 'Parts Co')).toBe('Parts Co')
})

describe('lines for the job', () => {
  const line = {
    inventoryPartId: 'p1',
    name: 'Oil filter',
    partNumber: 'OF-1001',
    barcode: '',
    unit: '',
    category: null,
    quantity: 2,
    netUnitCost: 100,
  }
  const pricing = { defaultMarkupPercent: 50, markupTiers: [], purchaseTaxPercent: null }

  it('are priced with the markup of the workshop', () => {
    const [job] = jobLinesFromInvoice([line], pricing as never)
    expect(job).toMatchObject({ unitCost: 100, markupPercent: 50, unitPrice: 150, total: 300 })
  })

  it('count the purchase tax into the cost first', () => {
    const [job] = jobLinesFromInvoice([line], { ...pricing, purchaseTaxPercent: 10 } as never)
    expect(job).toMatchObject({ unitCost: 110, costTaxPercent: 10, unitPrice: 165 })
  })

  it('take nothing off the shelf, even for a part that is stocked', () => {
    const [job] = jobLinesFromInvoice([line], pricing as never)
    expect(job.inventoryPartId ?? null).toBeNull()
  })
})
