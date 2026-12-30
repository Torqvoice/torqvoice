'use client'

import { useDateSettings } from '@/components/date-settings-context'
import { zonedDayKey } from '@/lib/timezone'
import { useFormatDate } from '@/lib/use-format-date'

/**
 * When a message was written: today's shows the time, an older one needs the
 * day too. Both on the workshop's clock and the day in its date format.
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
