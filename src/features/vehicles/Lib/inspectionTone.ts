import { startOfZonedDay } from '@/lib/timezone'

const DAY_MS = 86_400_000

/**
 * How urgent a periodic inspection date is. The date is a whole day: a car
 * due today can still go today, so it is overdue from tomorrow, on the
 * workshop's clock. The lists and counts draw the same line on the server.
 */
export function inspectionTone(
  dueAt: Date | string,
  timeZone?: string,
  now = new Date()
): 'overdue' | 'soon' | 'later' {
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const left = new Date(dueAt).getTime() - startOfZonedDay(now, zone).getTime()
  if (left < 0) return 'overdue'
  return left < 30 * DAY_MS ? 'soon' : 'later'
}
