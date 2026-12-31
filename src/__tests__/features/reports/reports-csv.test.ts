/**
 * The CSV button on the Reports page, as a spreadsheet opens the file.
 *
 * The headings went through the browser's URL escaping ("Parts%20Cost",
 * "Part%20%23"), amounts were written as printed money ("kr 1 234,50"), which
 * no spreadsheet can add up, and without a byte-order mark Excel garbled every
 * letter outside English.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  exportCustomersCsv,
  exportPartsCsv,
  exportRevenueCsv,
} from '@/features/reports/Components/csv-export'

let file = ''

beforeEach(() => {
  file = ''
  vi.stubGlobal(
    'Blob',
    class {
      constructor(parts: string[]) {
        file = parts.join('')
      }
    }
  )
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const lines = () =>
  file
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split('\r\n')

const part = {
  name: 'Brake pad',
  partNumber: null,
  usageCount: 2,
  totalQuantity: 3,
  totalRevenue: 1234.5,
  totalCost: 1400,
  netProfit: -165.5,
}

describe('a report exported as CSV', () => {
  it('writes 4.4 l three times over as 13.2', () => {
    const totalQuantity = 4.4 + 4.4 + 4.4
    exportPartsCsv({ parts: [{ ...part, name: 'Engine oil', totalQuantity }] } as any)

    expect(lines()[1].split(',')[3]).toBe('13.2')
  })

  it('has readable headings, in any language', () => {
    exportPartsCsv({ parts: [part] } as any, [
      'Part Name',
      'Part #',
      'Количество',
      'Total Qty',
      'Inntekt, netto',
      'Cost',
      'Net Profit',
    ])
    expect(lines()[0]).toBe(
      'Part Name,Part #,Количество,Total Qty,"Inntekt, netto",Cost,Net Profit'
    )
  })

  it('holds amounts as numbers a spreadsheet can add up, losses included', () => {
    exportPartsCsv({ parts: [part] } as any)
    expect(lines()[1]).toBe('Brake pad,,2,3,1234.50,1400.00,-165.50')
  })

  it('rounds away the noise of adding cents', () => {
    exportRevenueCsv({
      monthly: [
        {
          month: '2026-12',
          revenue: 20477.559999999998,
          collected: 387.5,
          count: 25,
          partsCost: 2740,
          partsRevenue: 9513,
          partsNetProfit: 6773,
          laborRevenue: 8504,
          netProfit: 15277,
        },
      ],
    } as any)
    expect(lines()[1]).toBe('2026-12,20477.56,387.50,25,2740.00,6773.00,8504.00,15277.00')
  })

  it('opens as UTF-8 in Excel and never as a formula', () => {
    exportCustomersCsv({
      topCustomers: [
        { id: 'c', name: 'Müller', company: '=HYPERLINK("x")', serviceCount: 1, totalSpent: 5 },
      ],
    } as any)
    expect(file.charCodeAt(0)).toBe(0xfeff)
    expect(lines()[1]).toBe(`Müller,"'=HYPERLINK(""x"")",1,5.00`)
  })
})
