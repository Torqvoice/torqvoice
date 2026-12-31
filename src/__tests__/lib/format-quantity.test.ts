/** What a count reads as on screen: the figure somebody would write down. */
import { describe, expect, it } from 'vitest'
import { formatQuantity } from '@/lib/format-quantity'

describe('formatQuantity', () => {
  it('leaves out the noise sums of decimals pick up', () => {
    expect(formatQuantity(5 - 0.9 - 0.9, 'l')).toBe('3.2 l')
    expect(formatQuantity(0.1 + 0.2)).toBe('0.3')
  })

  it('keeps every decimal somebody typed', () => {
    expect(formatQuantity(1.3333, 'h')).toBe('1.3333 h')
    expect(formatQuantity(-2.5, 'kg')).toBe('-2.5 kg')
  })
})
