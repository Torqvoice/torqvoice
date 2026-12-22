/**
 * The {year} in a quote number is the year on the workshop's calendar, not on
 * the server's, for the hours around New Year when the two differ.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveInvoicePrefix } from '@/lib/invoice-utils'

afterEach(() => {
  vi.useRealTimers()
})

describe('resolveInvoicePrefix', () => {
  it.each([
    ['already in the new year', '2026-12-31T12:00:00Z', 'Pacific/Auckland', 'QT-2027-'],
    ['still in the old year', '2027-01-01T03:00:00Z', 'America/New_York', 'QT-2026-'],
  ])('writes the workshop’s year when it is %s', (_name, now, timeZone, expected) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    expect(resolveInvoicePrefix('QT-{year}-', timeZone)).toBe(expected)
  })
})
