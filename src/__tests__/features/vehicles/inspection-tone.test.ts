/**
 * A periodic inspection date is a whole day. A car due today can still be
 * tested today, so the badge says soon, not overdue, until the next day
 * starts on the workshop's clock.
 */
import { expect, it } from 'vitest'
import { inspectionTone } from '@/features/vehicles/Lib/inspectionTone'

// Midnight at the start of 15 June in Auckland.
const due = '2026-06-14T12:00:00.000Z'
const tone = (now: string) => inspectionTone(due, 'Pacific/Auckland', new Date(now))

it('is soon the whole of the day it is due, and overdue from the next', () => {
  expect(tone('2026-06-14T12:01:00Z')).toBe('soon')
  expect(tone('2026-06-15T11:59:00Z')).toBe('soon')
  expect(tone('2026-06-15T12:00:00Z')).toBe('overdue')
})

it('is soon from thirty days before', () => {
  expect(tone('2026-05-14T12:00:00Z')).toBe('later')
  expect(tone('2026-05-16T12:00:00Z')).toBe('soon')
})
