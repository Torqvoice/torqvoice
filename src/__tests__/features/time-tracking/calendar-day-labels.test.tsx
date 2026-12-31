/**
 * A day the server already worked out as YYYY-MM-DD is written as that day,
 * also for a workshop more than twelve hours ahead of UTC: in Auckland's
 * summer the timesheet named every column a day late.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/timesheets',
}))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({
    dateFormat: 'MMM d, yyyy',
    timeFormat: '24h',
    timezone: 'Pacific/Auckland',
    weekStartDay: 1,
  }),
}))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@/features/time-tracking/Actions/timesheetActions', () => ({ getTimesheet: vi.fn() }))
vi.mock('@/features/time-tracking/Actions/timeEntryActions', () => ({}))
vi.mock('@/features/time-tracking/Actions/timeClockActions', () => ({}))
vi.mock('@/features/time-tracking/Components/TimeClockProvider', () => ({
  useClockEvents: () => undefined,
}))
vi.mock('@/features/time-tracking/Components/TimeEntryDialog', () => ({
  TimeEntryDialog: () => null,
}))
vi.mock('@/features/vehicles/Actions/reminderImportActions', () => ({
  importReminders: vi.fn(),
  previewReminderImport: vi.fn(),
}))

import TimesheetsClient from '@/app/(authenticated)/timesheets/timesheets-client'
import { previewReminderImport } from '@/features/vehicles/Actions/reminderImportActions'
import { ReminderImportDialog } from '@/features/vehicles/Components/ReminderImportDialog'

describe('days in Auckland in summer', () => {
  it('names the columns of the timesheet by their own weekday', () => {
    render(
      <TimesheetsClient
        initialError={null}
        initial={{
          timeZone: 'Pacific/Auckland',
          // Monday 12 to Sunday 18 January 2026.
          from: '2026-01-11T11:00:00.000Z',
          to: '2026-01-18T11:00:00.000Z',
          fromKey: '2026-01-12',
          toKey: '2026-01-18',
          askedToKey: '2026-01-18',
          technicians: [{ id: 'tech-1', name: 'Kari', color: '#336699' }],
          entries: [
            {
              id: 'entry-1',
              // Monday 08:00 to 10:00 in Auckland.
              startedAt: '2026-01-11T19:00:00.000Z',
              endedAt: '2026-01-11T21:00:00.000Z',
              durationMinutes: 120,
              note: null,
              source: 'app',
              editedAt: null,
              editedByName: null,
              technicianId: 'tech-1',
              technicianName: 'Kari',
              technicianColor: '#336699',
              job: {
                id: 'job-1',
                title: 'Brakes',
                status: 'completed',
                vehicleId: null,
                vehicleLabel: null,
                licensePlate: null,
              },
            },
          ],
          canEdit: true,
        }}
      />
    )
    const days = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(days.slice(1, 8)).toEqual([
      'Mon12',
      'Tue13',
      'Wed14',
      'Thu15',
      'Fri16',
      'Sat17',
      'Sun18',
    ])
    expect(screen.getByText('Jan 12, 2026 – Jan 18, 2026')).toBeInTheDocument()
  })

  it('previews an imported reminder on the day the file gives', async () => {
    vi.mocked(previewReminderImport).mockResolvedValue({
      success: true,
      data: {
        fileError: null,
        fileName: 'reminders.csv',
        dateFormat: 'ymd',
        columns: ['Title', 'Due'],
        ignoredColumns: [],
        rows: [{ line: 2, status: 'ready', title: 'Oil change', dueDay: '2026-01-14', raw: null }],
      },
    } as never)
    render(<ReminderImportDialog open onOpenChange={vi.fn()} unitSystem="metric" />)

    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'reminders.csv')] } })
    expect(await screen.findByText(/Jan 14, 2026/)).toBeInTheDocument()
  })
})
