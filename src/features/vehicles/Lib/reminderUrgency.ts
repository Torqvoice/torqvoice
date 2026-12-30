import { addZonedDays, zonedDayKey } from '@/lib/timezone'

export type ReminderUrgency = 'overdue' | 'due-soon' | 'normal'

export interface ReminderDue {
  isCompleted?: boolean
  dueDate: Date | string | null
  /** False for a day-only reminder, which is stored at noon that day. */
  hasDueTime?: boolean
  dueMileage: number | null
}

const DUE_SOON_DAYS = 7

/** Whether the vehicle's reading has reached the mileage the reminder is set for. */
export function mileageReached(dueMileage: number | null, mileage: number | null | undefined) {
  return !!dueMileage && !!mileage && mileage >= dueMileage
}

/**
 * How pressing a reminder is. It is due by its date or by its mileage,
 * whichever comes first. A reminder with only a day is due the whole of that
 * day on the workshop's clock, and overdue from the next one.
 */
export function reminderUrgency(
  reminder: ReminderDue,
  mileage: number | null | undefined,
  timeZone?: string,
  now = new Date()
): ReminderUrgency {
  if (reminder.isCompleted) return 'normal'
  if (mileageReached(reminder.dueMileage, mileage)) return 'overdue'
  if (!reminder.dueDate) return 'normal'

  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const due = new Date(reminder.dueDate)
  const dueDay = zonedDayKey(due, zone)
  const today = zonedDayKey(now, zone)
  if (dueDay < today || (reminder.hasDueTime && due < now)) return 'overdue'
  return dueDay <= zonedDayKey(addZonedDays(now, DUE_SOON_DAYS, zone), zone) ? 'due-soon' : 'normal'
}
