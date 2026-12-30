/**
 * A quote past its last valid day says so. It used to stay "Sent" for good, so
 * the workshop waited for a yes the customer could no longer give.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shownQuoteStatus } from '@/features/quotes/Lib/quoteStatus'

const AUCKLAND = 'Pacific/Auckland'

beforeEach(() => {
  vi.useFakeTimers()
  // 8 December in Auckland, still the 7th in UTC and in Los Angeles.
  vi.setSystemTime(new Date('2026-12-07T12:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('the status a quote is shown with', () => {
  // Midnight of the 7th in Auckland.
  const seventh = new Date('2026-12-06T11:00:00Z')

  it.each([
    'sent',
    'draft',
  ])('is expired once the last valid day of a %s quote is over', (status) => {
    expect(shownQuoteStatus({ status, validUntil: seventh }, AUCKLAND)).toBe('expired')
  })

  it('is as it was through the whole of the last valid day', () => {
    vi.setSystemTime(new Date('2026-12-07T10:59:00Z'))
    expect(shownQuoteStatus({ status: 'sent', validUntil: seventh }, AUCKLAND)).toBe('sent')
  })

  it("follows the workshop's day, not UTC's", () => {
    const eighth = new Date('2026-12-08T08:00:00Z')
    expect(shownQuoteStatus({ status: 'sent', validUntil: eighth }, 'America/Los_Angeles')).toBe(
      'sent'
    )
  })

  it.each([
    'accepted',
    'changes_requested',
    'rejected',
    'converted',
  ])('stays %s: the customer has answered', (status) => {
    expect(shownQuoteStatus({ status, validUntil: seventh }, AUCKLAND)).toBe(status)
  })

  it('never expires without a date', () => {
    expect(shownQuoteStatus({ status: 'sent', validUntil: null }, AUCKLAND)).toBe('sent')
  })
})
