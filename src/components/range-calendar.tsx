'use client'

import { useState, type ComponentProps } from 'react'
import type { PropsRange } from 'react-day-picker'
import { Calendar } from '@/components/ui/calendar'

/**
 * The calendar for picking a from and a to date: two months side by side where
 * they fit, one on a phone, where the second month pushed the button that
 * applies the range off the screen.
 *
 * Lives inside a popover, so it only mounts in the browser once it is opened;
 * that is why the window can be read on the first render.
 */
export function RangeCalendar({
  endMonthShown,
  ...props
}: Omit<ComponentProps<typeof Calendar>, 'mode' | 'numberOfMonths' | 'defaultMonth'> &
  Omit<PropsRange, 'mode'> & {
    /** The month to open on; with two on show, it is the second of them. */
    endMonthShown?: Date
  }) {
  const [months] = useState(() => (window.innerWidth < 768 ? 1 : 2))
  return (
    <Calendar
      {...props}
      mode="range"
      numberOfMonths={months}
      defaultMonth={
        endMonthShown &&
        new Date(endMonthShown.getFullYear(), endMonthShown.getMonth() - (months - 1))
      }
    />
  )
}
