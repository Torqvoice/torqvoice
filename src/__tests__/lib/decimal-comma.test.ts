import { describe, expect, it } from 'vitest'
import { pointFromComma, writesDecimalComma } from '@/lib/decimal-comma'

describe('writesDecimalComma', () => {
  it('follows how the workshop writes its money', () => {
    expect(writesDecimalComma('NOK', 'en-US')).toBe(true)
    expect(writesDecimalComma('EUR', 'de-DE')).toBe(true)
    expect(writesDecimalComma('USD', 'nb-NO')).toBe(false)
    expect(writesDecimalComma('GBP', 'en-GB')).toBe(false)
  })

  it('leaves the comma as thousands in Ireland and Malta', () => {
    expect(writesDecimalComma('EUR', 'en-IE')).toBe(false)
    expect(writesDecimalComma('EUR', 'en-MT')).toBe(false)
  })
})

describe('pointFromComma', () => {
  it('reads a pasted figure with a decimal comma', () => {
    expect(pointFromComma('1,5')).toBe('1.5')
    expect(pointFromComma('1 234,50 kr')).toBe('1234.50')
    expect(pointFromComma('1.234,50 €')).toBe('1234.50')
    expect(pointFromComma('-2,25')).toBe('-2.25')
  })

  it('leaves everything else to the browser', () => {
    expect(pointFromComma('1500')).toBeNull()
    expect(pointFromComma('12.5')).toBeNull()
    expect(pointFromComma('1,234.50')).toBeNull()
    expect(pointFromComma('1,2,3')).toBeNull()
    expect(pointFromComma('')).toBeNull()
  })
})
