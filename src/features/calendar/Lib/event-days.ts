import { eachDay } from '@/features/workshop-calendar/Lib/calendar'
import { zonedDayKey, zonedTimeInput } from '@/lib/timezone'

/** Where something that runs over several days begins and ends. */
export interface EventStretch {
  startDate: string
  startTime: string
  endDate: string
  endTime: string
}

export interface EventDay {
  /** YYYY-MM-DD in the workshop's time zone. */
  date: string
  /** HH:MM, or null on a day it fills. */
  time: string | null
  endTime: string | null
  /** Only when it runs over more than one day. */
  stretch?: EventStretch
}

/**
 * The days a booking covers between two days, inclusive: from its start to the
 * end of the first day, all of every day between, and up to its end on the
 * last. A car on the lift from Monday to Thursday is in the way on Tuesday
 * too, and a calendar that only shows Monday invites a second booking there.
 *
 * The last instant belongs to the day it falls on, so something that ends at
 * midnight stops the day before.
 */
export function eventDays(
  startAt: Date,
  endAt: Date | null,
  timeZone: string,
  range: { start: string; end: string }
): EventDay[] {
  const startDate = zonedDayKey(startAt, timeZone)
  const startTime = zonedTimeInput(startAt, timeZone)
  const ends = endAt && endAt > startAt ? endAt : null
  const lastDate = ends ? zonedDayKey(new Date(ends.getTime() - 1), timeZone) : startDate
  const from = startDate > range.start ? startDate : range.start
  const to = lastDate < range.end ? lastDate : range.end
  if (from > to) return []

  const endDate = ends ? zonedDayKey(ends, timeZone) : startDate
  const endTime = ends ? zonedTimeInput(ends, timeZone) : null
  if (startDate === lastDate) {
    return [
      { date: startDate, time: startTime, endTime: endDate === startDate ? endTime : '23:59' },
    ]
  }

  const stretch = { startDate, startTime, endDate, endTime: endTime ?? '00:00' }
  return eachDay(from, to).map((date) => {
    const begins = date === startDate && startTime !== '00:00'
    const stops = date === lastDate && endDate === lastDate
    return {
      date,
      time: begins ? startTime : stops ? '00:00' : null,
      endTime: stops ? endTime : begins ? '23:59' : null,
      stretch,
    }
  })
}
