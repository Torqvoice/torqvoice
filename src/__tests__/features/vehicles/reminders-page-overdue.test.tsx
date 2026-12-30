/**
 * What the reminders page says is overdue. A reminder is set for a day, for a
 * mileage, or both, and whichever comes first makes it due. One set for a
 * mileage used to sit there without a word however far the car had driven.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render as renderBare, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { ConfirmProvider } from '@/components/confirm-dialog'

// The workshop is in Auckland, far from the server's UTC.
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({ timezone: 'Pacific/Auckland', dateFormat: 'MM/dd/yyyy' }),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/features/vehicles/Actions/reminderActions', () => ({
  toggleReminder: vi.fn(),
  deleteReminder: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/vehicles/Components/ReminderFormDialog', () => ({
  ReminderFormDialog: () => null,
}))
vi.mock('@/features/vehicles/Components/ReminderImportDialog', () => ({
  ReminderImportDialog: () => null,
}))

import { toast } from 'sonner'
import { toggleReminder } from '@/features/vehicles/Actions/reminderActions'
import { RemindersPageClient } from '@/features/vehicles/Components/RemindersPageClient'

// Deleting and leaving ask first through the shared confirm dialog, so every
// render sits inside its provider, as the app's layout does.
const render = (ui: ReactElement) => renderBare(ui, { wrapper: ConfirmProvider })

type Reminder = Parameters<typeof RemindersPageClient>[0]['reminders'][number]

const reminder = (over: Partial<Reminder>, mileage = 45_000): Reminder => ({
  id: 'r1',
  title: 'Oil change',
  description: null,
  dueDate: null,
  hasDueTime: false,
  dueMileage: null,
  isCompleted: false,
  notifyInApp: true,
  notifyEmail: false,
  createdAt: new Date('2026-01-01'),
  customer: null,
  vehicle: { id: 'v1', make: 'Volvo', model: 'V70', year: 2012, licensePlate: 'EK12345', mileage },
  ...over,
})

function show(r: Reminder) {
  render(<RemindersPageClient reminders={[r]} unitSystem="metric" />)
  return {
    overdue: screen.queryAllByText('Overdue').length > 0,
    counted: screen.queryByText('1 overdue') !== null,
    dueSoon: screen.queryByText('Due Soon') !== null,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a reminder with a mileage', () => {
  it('is overdue once the car has driven that far', () => {
    expect(show(reminder({ dueMileage: 40_000 }))).toMatchObject({ overdue: true, counted: true })
  })

  it('is not before that', () => {
    expect(show(reminder({ dueMileage: 60_000 }))).toMatchObject({ overdue: false, counted: false })
  })

  it('is overdue by mileage while its date is still far off', () => {
    vi.setSystemTime(new Date('2026-11-01T00:00:00Z'))
    const both = reminder({ dueMileage: 40_000, dueDate: new Date('2027-05-01T00:00:00Z') })
    expect(show(both)).toMatchObject({ overdue: true })
  })

  it('stands with the overdue ones, above a date still to come', () => {
    vi.setSystemTime(new Date('2026-11-01T00:00:00Z'))
    render(
      <RemindersPageClient
        reminders={[
          reminder({ id: 'r2', title: 'Tyres', dueDate: new Date('2027-05-01T00:00:00Z') }),
          reminder({ dueMileage: 40_000 }),
        ]}
        unitSystem="metric"
      />
    )
    const titles = screen.getAllByText(/^(Tyres|Oil change)$/).map((el) => el.textContent)
    expect(titles).toEqual(['Oil change', 'Tyres'])
  })

  it('is left alone when completed', () => {
    render(
      <RemindersPageClient
        reminders={[
          reminder({ dueMileage: 40_000, isCompleted: true }),
          reminder({ id: 'r2', title: 'Tyres' }),
        ]}
        unitSystem="metric"
      />
    )
    expect(screen.queryByText('Overdue')).toBeNull()
  })
})

describe('a reminder for a day without a time', () => {
  // Saved as noon on 15 June in Auckland.
  const forTheDay = reminder({ dueDate: new Date('2026-06-15T00:00:00Z') })

  it('is due the whole of that day, not overdue from noon', () => {
    // 17:00 on the 15th in Auckland.
    vi.setSystemTime(new Date('2026-06-15T05:00:00Z'))
    expect(show(forTheDay)).toEqual({ overdue: false, counted: false, dueSoon: true })
  })

  it('is overdue from the next day', () => {
    // 00:30 on the 16th in Auckland, still the 15th in UTC.
    vi.setSystemTime(new Date('2026-06-15T12:30:00Z'))
    expect(show(forTheDay)).toEqual({ overdue: true, counted: true, dueSoon: false })
  })

  it('is overdue once its time has passed when it has one', () => {
    vi.setSystemTime(new Date('2026-06-15T05:00:00Z'))
    expect(show({ ...forTheDay, hasDueTime: true })).toMatchObject({ overdue: true })
  })
})

it('says so when a reminder could not be ticked off', async () => {
  vi.mocked(toggleReminder).mockResolvedValue({ success: false } as never)
  render(<RemindersPageClient reminders={[reminder({})]} unitSystem="metric" />)
  // The round tick before the title.
  const row = screen.getByText('Oil change').parentElement?.parentElement as HTMLElement
  fireEvent.click(row.querySelector('button') as HTMLElement)
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save reminder'))
})
