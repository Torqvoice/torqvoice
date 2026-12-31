/**
 * The week numbers beside the month, for a workshop whose week starts on a
 * Sunday or a Saturday. The row Sunday 3 to Saturday 9 January 2027 is week
 * 1 on the wall and on the work board; counted from its Sunday it is 53.
 */

import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/features/calendar/Components/CalendarDayCell', () => ({ CalendarDayCell: () => null }))
vi.mock('@/features/calendar/Components/useDayFormatter', () => ({
  useDayFormatter: () => ({
    dateTime: (date: Date, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-US', options).format(date),
  }),
}))

import { MonthView } from '@/features/calendar/Components/MonthView'
import { getMonthGridDays } from '@/features/calendar/Lib/calendar-range'

beforeEach(() => vi.clearAllMocks())

function weekNumbers(weekStartDay: number, showWeekends = true) {
  render(
    <MonthView
      days={getMonthGridDays(2027, 0, weekStartDay)}
      month={0}
      eventsByDate={new Map()}
      todayStr="2027-01-05"
      selectedDateStr="2027-01-05"
      showWeekends={showWeekends}
      showWeekNumbers
      actions={{} as never}
      onSelectDate={vi.fn()}
      onOpenDay={vi.fn()}
    />
  )
  return screen.getAllByText(/^\d+$/).map((el) => Number(el.textContent))
}

describe('week numbers in the month', () => {
  it.each([
    ['Monday', 1],
    ['Sunday', 0],
    ['Saturday', 6],
  ])('are those of the working week when it starts on a %s', (_day, weekStartDay) => {
    expect(weekNumbers(weekStartDay).slice(0, 5)).toEqual([53, 1, 2, 3, 4])
  })

  it('stay the same with the weekend hidden', () => {
    expect(weekNumbers(0, false).slice(0, 5)).toEqual([53, 1, 2, 3, 4])
  })
})
