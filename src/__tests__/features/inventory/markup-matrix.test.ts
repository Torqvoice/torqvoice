import { describe, expect, it } from 'vitest'
import {
  costFromNetAndTax,
  markupPercentForCost,
  netFromCostAndTax,
  parsePurchaseTaxPercent,
  parseMarkupTiers,
  repricePartRow,
  resolvePartPrice,
  serializeMarkupTiers,
} from '@/features/inventory/Lib/partPricing'
import { emptyPart } from '@/features/vehicles/Components/service-edit/form-types'
import { editorPartRow } from '@/features/vehicles/Lib/partLines'
import { emptyPart as emptyQuotePart } from '@/features/quotes/Components/quote-page-types'
import { tiersFromDrafts } from '@/features/settings/Components/MarkupMatrixEditor'

const MATRIX = [
  { upTo: 20, percent: 100 },
  { upTo: 60, percent: 70 },
  { upTo: null, percent: 30 },
]

describe('markup matrix bands', () => {
  it('sells each cost at the markup of the band it falls in', () => {
    expect(markupPercentForCost(5, { markupTiers: MATRIX })).toBe(100)
    expect(markupPercentForCost(35, { markupTiers: MATRIX })).toBe(70)
    expect(markupPercentForCost(500, { markupTiers: MATRIX })).toBe(30)
  })

  it('puts a cost on a ceiling in the band below it', () => {
    expect(markupPercentForCost(20, { markupTiers: MATRIX })).toBe(100)
    expect(markupPercentForCost(20.01, { markupTiers: MATRIX })).toBe(70)
    expect(markupPercentForCost(60, { markupTiers: MATRIX })).toBe(70)
  })

  it('uses the default markup when there is no matrix', () => {
    expect(markupPercentForCost(35, { defaultMarkupPercent: 40 })).toBe(40)
    expect(markupPercentForCost(35, { defaultMarkupPercent: 40, markupTiers: [] })).toBe(40)
  })

  it('ignores the default markup while a matrix is set', () => {
    expect(markupPercentForCost(35, { defaultMarkupPercent: 40, markupTiers: MATRIX })).toBe(70)
  })
})

describe('reading the stored matrix', () => {
  it('round-trips what the settings page saves', () => {
    expect(parseMarkupTiers(serializeMarkupTiers(MATRIX))).toEqual(MATRIX)
  })

  it('reads an unset or broken setting as no matrix', () => {
    expect(parseMarkupTiers(undefined)).toEqual([])
    expect(parseMarkupTiers('')).toEqual([])
    expect(parseMarkupTiers('not json')).toEqual([])
    expect(parseMarkupTiers('{"upTo":20}')).toEqual([])
    expect(serializeMarkupTiers([])).toBe('')
  })

  it('sorts bands typed out of order and keeps one per ceiling', () => {
    expect(
      parseMarkupTiers([
        { upTo: 60, percent: 70 },
        { upTo: 20, percent: 100 },
        { upTo: 20, percent: 90 },
        { upTo: null, percent: 30 },
      ])
    ).toEqual(MATRIX)
  })

  it('drops bands it cannot use rather than pricing parts with them', () => {
    expect(
      parseMarkupTiers([
        { upTo: -5, percent: 50 },
        { upTo: 20, percent: '' },
        { upTo: 30, percent: -100 },
        { upTo: 'abc', percent: 10 },
        { upTo: 60, percent: 70 },
        { upTo: null, percent: 30 },
      ])
    ).toEqual([
      { upTo: 60, percent: 70 },
      { upTo: null, percent: 30 },
    ])
  })

  it('closes a matrix with no open band at the last band, so no cost goes unmarked', () => {
    const tiers = parseMarkupTiers([
      { upTo: 20, percent: 100 },
      { upTo: 60, percent: 70 },
    ])
    expect(tiers.at(-1)).toEqual({ upTo: null, percent: 70 })
    expect(markupPercentForCost(1000, { markupTiers: tiers })).toBe(70)
  })

  it('treats the last band on the settings page as the open one, whatever its ceiling held', () => {
    expect(
      tiersFromDrafts([
        { upTo: '20', percent: '100' },
        { upTo: '60', percent: '70' },
        { upTo: '999', percent: '30' },
      ])
    ).toEqual(MATRIX)
  })
})

describe('stock parts under a matrix', () => {
  it('prices a stocked part by its band when markup applies to inventory', () => {
    expect(
      resolvePartPrice(
        { unitCost: 42, sellPrice: 99 },
        { markupAppliesToInventory: true, markupTiers: MATRIX }
      )
    ).toEqual({ unitPrice: 71.4, markupPercent: 70 })
  })

  it('keeps the part’s own sell price when markup does not apply to inventory', () => {
    expect(
      resolvePartPrice({ unitCost: 42, sellPrice: 99 }, { markupTiers: MATRIX }).unitPrice
    ).toBe(99)
  })
})

describe('a line priced by the matrix', () => {
  const blank = () => emptyPart(50, MATRIX)

  it('starts on the matrix rather than the default markup', () => {
    expect(blank()).toMatchObject({ markupPercent: 100, markupFollowsTiers: true })
    expect(emptyPart(50)).toMatchObject({ markupPercent: 50 })
    expect(emptyPart(50).markupFollowsTiers).toBeUndefined()
  })

  it('moves to the band of the cost that is typed', () => {
    const row = { ...blank(), unitCost: 42 }
    expect(repricePartRow(row, 'unitCost', { markupTiers: MATRIX })).toEqual({
      unitPrice: 71.4,
      markupPercent: 70,
      priceOverridden: false,
      markupFollowsTiers: true,
    })
  })

  it('keeps a markup typed by hand when the cost changes afterwards', () => {
    const typed = repricePartRow({ ...blank(), unitCost: 42, markupPercent: 25 }, 'markupPercent', {
      markupTiers: MATRIX,
    })
    expect(typed.markupFollowsTiers).toBe(false)
    const recosted = repricePartRow({ ...typed, unitCost: 260 }, 'unitCost', {
      markupTiers: MATRIX,
    })
    expect(recosted).toMatchObject({ markupPercent: 25, unitPrice: 325 })
  })

  it('keeps a price typed by hand when the cost changes afterwards', () => {
    const typed = repricePartRow({ ...blank(), unitCost: 42, unitPrice: 80 }, 'unitPrice', {
      markupTiers: MATRIX,
    })
    expect(typed.markupFollowsTiers).toBe(false)
    const recosted = repricePartRow({ ...typed, unitCost: 10 }, 'unitCost', {
      markupTiers: MATRIX,
    })
    expect(recosted.unitPrice).toBe(80)
  })

  it('starts a quote line on the same matrix as a work order line', () => {
    expect(emptyQuotePart({ markupTiers: MATRIX })).toMatchObject({
      markupPercent: 100,
      markupFollowsTiers: true,
    })
    expect(emptyQuotePart({ defaultMarkupPercent: 40 }).markupPercent).toBe(40)
  })
})

describe('a saved line read back into the editor', () => {
  const saved = {
    partNumber: null,
    name: 'Brake pads front',
    quantity: 1,
    unitPrice: 71.4,
    total: 71.4,
    unitCost: 42,
    markupPercent: 70,
    inventoryPartId: null,
    taxable: true,
  }

  it('still follows the matrix after a save, so a new cost moves it to its band', () => {
    const row = editorPartRow(saved, MATRIX)
    expect(row.markupFollowsTiers).toBe(true)
    expect(
      repricePartRow({ ...row, unitCost: 8.5 }, 'unitCost', { markupTiers: MATRIX })
    ).toMatchObject({ markupPercent: 100, unitPrice: 17 })
  })

  it('keeps a typed markup or price, and a stock line, off the matrix', () => {
    expect(
      editorPartRow({ ...saved, markupPercent: 25, unitPrice: 52.5, total: 52.5 }, MATRIX)
    ).not.toHaveProperty('markupFollowsTiers')
    expect(editorPartRow({ ...saved, unitPrice: 80, total: 80 }, MATRIX)).not.toHaveProperty(
      'markupFollowsTiers'
    )
    expect(editorPartRow({ ...saved, inventoryPartId: 'part-1' }, MATRIX)).not.toHaveProperty(
      'markupFollowsTiers'
    )
    expect(editorPartRow(saved)).not.toHaveProperty('markupFollowsTiers')
  })

  it('refuses negative bands, which no line on a job can carry', () => {
    expect(
      parseMarkupTiers([
        { upTo: 20, percent: -10 },
        { upTo: null, percent: 30 },
      ])
    ).toEqual([{ upTo: null, percent: 30 }])
  })
})

describe('purchase tax on part costs', () => {
  it('adds the purchase tax to the net price, and finds the net price again', () => {
    expect(costFromNetAndTax(40, 7)).toBe(42.8)
    expect(costFromNetAndTax('9.99', 7)).toBe(10.69)
    expect(netFromCostAndTax(42.8, 7)).toBe(40)
    expect(netFromCostAndTax(10.69, 7)).toBe(9.99)
    expect(costFromNetAndTax(120, 0)).toBe(120)
  })

  it('reads a blank or unusable rate as no purchase tax, not 0%', () => {
    expect(parsePurchaseTaxPercent('')).toBeNull()
    expect(parsePurchaseTaxPercent(undefined)).toBeNull()
    expect(parsePurchaseTaxPercent('abc')).toBeNull()
    expect(parsePurchaseTaxPercent('150')).toBeNull()
    expect(parsePurchaseTaxPercent('-1')).toBeNull()
    expect(parsePurchaseTaxPercent('0')).toBe(0)
    expect(parsePurchaseTaxPercent('7')).toBe(7)
  })

  it('starts new work order and quote lines on the workshop rate', () => {
    expect(emptyPart(0, [], 7).costTaxPercent).toBe(7)
    expect(emptyPart(0).costTaxPercent).toBeNull()
    expect(emptyQuotePart({ purchaseTaxPercent: 7 }).costTaxPercent).toBe(7)
  })

  it('prices markup from the cost with the tax in, so the matrix picks its band from it', () => {
    // 19.50 net is in the first band, but 20.87 with tax is in the second.
    const cost = costFromNetAndTax(19.5, 7)
    expect(markupPercentForCost(cost, { markupTiers: MATRIX })).toBe(70)
  })

  it('keeps the line rate through a save and reload', () => {
    const row = editorPartRow({
      partNumber: null,
      name: 'Brake pads front',
      quantity: 1,
      unitPrice: 72.76,
      total: 72.76,
      unitCost: 42.8,
      markupPercent: 70,
      costTaxPercent: 7,
      inventoryPartId: null,
      taxable: true,
    })
    expect(row.costTaxPercent).toBe(7)
  })
})
