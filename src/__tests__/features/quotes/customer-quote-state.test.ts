/**
 * Where a quote stands for its customer, and the mark that tells whether it
 * still reads as it did when they opened it.
 */
import { describe, expect, it } from 'vitest'
import { customerQuoteState } from '@/features/portal/Lib/quoteVisibility'
import { quoteVersion } from '@/features/quotes/Lib/quoteVersion.server'

describe('where a quote stands for the customer', () => {
  it('waits while it is sent and valid, and has run out after its last day', () => {
    expect(customerQuoteState('sent', true)).toBe('waiting')
    expect(customerQuoteState('sent', false)).toBe('expired')
  })

  it.each([
    'accepted',
    'changes_requested',
    'rejected',
    'expired',
    'converted',
  ])('stays %s whatever the last valid day', (status) => {
    expect(customerQuoteState(status, true)).toBe(status)
    expect(customerQuoteState(status, false)).toBe(status)
  })
})

describe('the version of a quote', () => {
  const quote = {
    title: 'Brakes',
    description: null,
    subtotal: 100,
    discountAmount: 0,
    taxRate: 25,
    taxAmount: 25,
    totalAmount: 125,
    partItems: [{ name: 'Pads', quantity: 1, unitPrice: 100, total: 100, excluded: false }],
    laborItems: [],
  }

  it('is the same for a row with more on it, such as when it was last opened', () => {
    const opened = { ...quote, updatedAt: new Date(), lastViewedAt: new Date(), status: 'sent' }
    expect(quoteVersion(opened)).toBe(quoteVersion(quote))
  })

  it('changes with the price, the lines and what a line costs', () => {
    const versions = [
      quote,
      { ...quote, totalAmount: 130 },
      { ...quote, title: 'Brakes, front' },
      { ...quote, partItems: [{ ...quote.partItems[0], quantity: 2 }] },
      { ...quote, partItems: [] },
    ].map(quoteVersion)
    expect(new Set(versions).size).toBe(versions.length)
  })
})
