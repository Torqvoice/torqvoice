export type ReminderUrgency = 'overdue' | 'due-soon' | 'normal'

export interface ReminderDue {
  isCompleted?: boolean
  dueDate: Date | string | null
  dueMileage: number | null
}

const DUE_SOON_DAYS = 7

/** Whether the vehicle's reading has reached the mileage the reminder is set for. */
export function mileageReached(dueMileage: number | null, mileage: number | null | undefined) {
  return !!dueMileage && !!mileage && mileage >= dueMileage
}

/**
 * How pressing a reminder is. It is due by its date or by its mileage,
 * whichever comes first.
 */
export function reminderUrgency(
  reminder: ReminderDue,
  mileage: number | null | undefined,
  now = new Date()
): ReminderUrgency {
  if (reminder.isCompleted) return 'normal'
  if (mileageReached(reminder.dueMileage, mileage)) return 'overdue'
  if (!reminder.dueDate) return 'normal'

  const due = new Date(reminder.dueDate)
  if (due < now) return 'overdue'
  const soon = new Date(now)
  soon.setDate(soon.getDate() + DUE_SOON_DAYS)
  return due <= soon ? 'due-soon' : 'normal'
}
