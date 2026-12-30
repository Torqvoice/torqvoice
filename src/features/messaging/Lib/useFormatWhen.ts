'use client'

import { useDateSettings } from '@/components/date-settings-context'
import { zonedDayKey } from '@/lib/timezone'
import { useFormatDate } from '@/lib/use-format-date'

/**
 * When a message was sent. Today's show the time; older ones need the day
 * too, or last month's reply reads as this morning's. Both on the workshop's
 * clock and the day in its date format.
 */
export function useFormatWhen(): (value: string | Date) => string {
  const { timezone } = useDateSettings()
  const { formatDateTime, formatTime } = useFormatDate()
  return (value) => {
    const date = new Date(value)
    const zone = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
    if (zonedDayKey(date, zone) === zonedDayKey(new Date(), zone)) return formatTime(date)
    return formatDateTime(date)
  }
}
