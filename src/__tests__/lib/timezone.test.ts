import { describe, expect, it } from 'vitest'
import {
  addZonedDays,
  atZonedTime,
  isZonedWeekend,
  printTimeZone,
  safeTimeZone,
  startOfZonedDay,
  zoneOffsetMinutes,
  zonedDate,
  zonedDayKey,
  zonedParts,
} from '@/lib/timezone'

/**
 * The server may run in UTC while the workshop is in Oslo. These pin the
 * arithmetic to instants, so they pass whatever TZ the test process has.
 */
describe('timezone helpers', () => {
  it('turns an Oslo wall-clock time into the right instant, summer and winter', () => {
    expect(zonedDate(2026, 9, 14, 10, 30, 'Europe/Oslo').toISOString()).toBe(
      '2026-09-14T08:30:00.000Z'
    )
    expect(zonedDate(2026, 1, 14, 10, 30, 'Europe/Oslo').toISOString()).toBe(
      '2026-01-14T09:30:00.000Z'
    )
    expect(zonedDate(2026, 9, 14, 10, 30, 'UTC').toISOString()).toBe('2026-09-14T10:30:00.000Z')
    expect(zonedDate(2026, 9, 14, 10, 30, 'America/New_York').toISOString()).toBe(
      '2026-09-14T14:30:00.000Z'
    )
  })

  it('reads the wall clock back', () => {
    const p = zonedParts(new Date('2026-09-14T08:30:00Z'), 'Europe/Oslo')
    expect(p).toMatchObject({ year: 2026, month: 9, day: 14, hour: 10, minute: 30, weekday: 1 })
    expect(zonedDayKey(new Date('2026-09-14T22:30:00Z'), 'Europe/Oslo')).toBe('2026-09-15')
    expect(zonedDayKey(new Date('2026-09-14T22:30:00Z'), 'UTC')).toBe('2026-09-14')
  })

  it('finds the start of the day and steps days across a DST change', () => {
    const start = startOfZonedDay(new Date('2026-10-24T20:00:00Z'), 'Europe/Oslo')
    expect(start.toISOString()).toBe('2026-10-23T22:00:00.000Z')
    // Sunday 25 October 2026 is when Oslo leaves summer time.
    const monday = addZonedDays(start, 2, 'Europe/Oslo')
    expect(zonedParts(monday, 'Europe/Oslo')).toMatchObject({ day: 26, hour: 0, minute: 0 })
    expect(atZonedTime(monday, '08:00', 'Europe/Oslo').toISOString()).toBe(
      '2026-10-26T07:00:00.000Z'
    )
  })

  it('knows a weekend by the shop clock, not the server clock', () => {
    // Friday 23:30 in UTC is already Saturday 01:30 in Oslo.
    const late = new Date('2026-09-18T23:30:00Z')
    expect(isZonedWeekend(late, 'UTC')).toBe(false)
    expect(isZonedWeekend(late, 'Europe/Oslo')).toBe(true)
  })

  it('falls back for an empty or invalid zone', () => {
    expect(safeTimeZone('Europe/Oslo')).toBe('Europe/Oslo')
    expect(safeTimeZone('')).toBe('UTC')
    expect(safeTimeZone('Mars/Olympus')).toBe('UTC')
  })
})

/**
 * `zonedDate` as it was before a time the clocks jump over got its own
 * answer. Every time that exists must still resolve to the same instant.
 */
function twoPassZonedDate(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  tz: string
): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0, 0)
  const offset = zoneOffsetMinutes(new Date(guess), tz)
  const result = guess - offset * 60_000
  const check = zoneOffsetMinutes(new Date(result), tz)
  return new Date(check === offset ? result : guess - check * 60_000)
}

/** The wall clock as one comparable number. */
function wall(date: Date, tz: string): number {
  const p = zonedParts(date, tz)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
}

describe('days whose clocks go forward at midnight', () => {
  // [zone, the day, its first instant (01:00 on the wall), the day after]
  const DAYS: [string, [number, number, number], string, string][] = [
    ['America/Santiago', [2026, 9, 6], '2026-09-06T04:00:00.000Z', '2026-09-07'],
    ['America/Havana', [2026, 3, 8], '2026-03-08T05:00:00.000Z', '2026-03-09'],
    ['America/Asuncion', [2023, 10, 1], '2023-10-01T04:00:00.000Z', '2023-10-02'],
    ['Africa/Cairo', [2026, 4, 24], '2026-04-23T22:00:00.000Z', '2026-04-25'],
    ['Asia/Beirut', [2026, 3, 29], '2026-03-28T22:00:00.000Z', '2026-03-30'],
  ]

  it.each(DAYS)('starts %s on the day itself, not the evening before', (tz, [y, m, d], first) => {
    const start = zonedDate(y, m, d, 0, 0, tz)
    expect(start.toISOString()).toBe(first)
    expect(zonedParts(start, tz)).toMatchObject({ year: y, month: m, day: d, hour: 1, minute: 0 })
    // Any time of that day finds the same start.
    expect(startOfZonedDay(new Date(start.getTime() + 15 * 3_600_000), tz)).toEqual(start)
  })

  it.each(DAYS)('steps across it in %s, forwards and backwards', (tz, [y, m, d], first, after) => {
    const before = zonedDate(y, m, d - 1, 0, 0, tz)
    const start = addZonedDays(before, 1, tz)
    expect(start.toISOString()).toBe(first)
    expect(zonedDayKey(addZonedDays(start, 1, tz), tz)).toBe(after)
    expect(addZonedDays(addZonedDays(start, 1, tz), -1, tz)).toEqual(start)
    expect(addZonedDays(start, -1, tz)).toEqual(before)
  })
})

describe('zonedDate around every change of the clocks', () => {
  const ZONES = [
    'UTC',
    'Europe/Oslo',
    'Europe/London',
    'Europe/Lisbon',
    'Europe/Athens',
    'Europe/Dublin',
    'Atlantic/Azores',
    'America/New_York',
    'America/Chicago',
    'America/Los_Angeles',
    'America/St_Johns',
    'America/Sao_Paulo',
    'America/Santiago',
    'America/Havana',
    'America/Asuncion',
    'America/Nuuk',
    'Africa/Cairo',
    'Africa/Casablanca',
    'Asia/Beirut',
    'Asia/Tehran',
    'Asia/Kathmandu',
    'Asia/Kolkata',
    'Asia/Tokyo',
    'Asia/Gaza',
    'Australia/Sydney',
    'Australia/Lord_Howe',
    'Pacific/Auckland',
    'Pacific/Chatham',
    'Pacific/Apia',
    'Pacific/Kiritimati',
    'Pacific/Pago_Pago',
  ]

  it('leaves a time that exists where it was, and moves one that does not to the first instant after', () => {
    let gaps = 0
    for (const tz of ZONES) {
      // The days either side of every change of offset in a few years, and the year's plain days thinned out.
      for (const year of [2011, 2018, 2026]) {
        let previous = zoneOffsetMinutes(new Date(Date.UTC(year, 0, 1)), tz)
        for (let day = 1; day <= 365; day++) {
          const offset = zoneOffsetMinutes(new Date(Date.UTC(year, 0, 1 + day)), tz)
          const changed = offset !== previous
          previous = offset
          if (!changed && day % 30 !== 0) continue
          for (let m = -36 * 60; m <= 36 * 60; m += changed ? 15 : 7 * 60) {
            const w = new Date(Date.UTC(year, 0, day, 0, m))
            const args = [
              w.getUTCFullYear(),
              w.getUTCMonth() + 1,
              w.getUTCDate(),
              w.getUTCHours(),
              w.getUTCMinutes(),
              tz,
            ] as const
            const got = zonedDate(...args)
            const old = twoPassZonedDate(...args)
            if (wall(old, tz) === w.getTime()) {
              if (got.getTime() !== old.getTime())
                expect.fail(`${tz} ${w.toISOString()} moved from ${old.toISOString()}`)
              continue
            }
            gaps++
            const minuteBefore = new Date(got.getTime() - 60_000)
            if (!(wall(got, tz) > w.getTime() && wall(minuteBefore, tz) < w.getTime()))
              expect.fail(`${tz} ${w.toISOString()} gave ${got.toISOString()}`)
          }
        }
      }
    }
    expect(gaps).toBeGreaterThan(100)
  })
})

describe('the zone a printed document is dated in', () => {
  it('is the one the workshop chose, else the one its browser reported', () => {
    const chosen = 'workshop.timezone'
    const detected = 'workshop.timezoneDetected'
    expect(printTimeZone({ [chosen]: 'Pacific/Auckland', [detected]: 'Europe/Oslo' })).toBe(
      'Pacific/Auckland'
    )
    // Left on automatic, which is stored as an empty choice.
    expect(printTimeZone({ [chosen]: '', [detected]: 'Pacific/Auckland' })).toBe('Pacific/Auckland')
    expect(printTimeZone({})).toBeUndefined()
  })
})
