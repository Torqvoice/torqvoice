/**
 * An empty calendar says why it is empty. "Nothing scheduled" over days that
 * could not be loaded, or whose entries are only switched off in the list, had
 * the front desk promise a full day to a customer.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@/features/calendar/Actions/calendarActions'
import { DEFAULT_CALENDAR_PREFERENCES } from '@/features/calendar/Lib/calendar-preferences'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)
const getCalendarEvents = vi.hoisted(() => vi.fn())
vi.mock('@/features/calendar/Actions/calendarActions', () => ({ getCalendarEvents }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/calendar',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }))
vi.mock('@/components/date-settings-context', () => ({
  useDateSettings: () => ({
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '24h',
    timezone: 'UTC',
    weekStartDay: 1,
  }),
}))
vi.mock('@/features/calendar/Components/useDayFormatter', () => ({
  useDayFormatter: () => ({
    dateTime: (date: Date, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-US', options).format(date),
  }),
}))
vi.mock('@/features/shortcuts/Components/ShortcutsProvider', () => ({ useShortcut: vi.fn() }))
vi.mock('@/features/workshop-calendar/Actions/absenceActions', () => ({ listAbsences: vi.fn() }))
// The dialogs the calendar opens, the views and the list beside them are their
// own; what is under test is the note over the days.
const nothing = vi.hoisted(() => () => null)
vi.mock('@/components/vehicle-picker-dialog', () => ({ VehiclePickerDialog: nothing }))
vi.mock('@/features/vehicles/Components/ReminderFormDialog', () => ({
  ReminderFormDialog: nothing,
}))
vi.mock('@/features/scheduled-messages/Components/ScheduleMessageDialog', () => ({
  ScheduleMessageDialog: nothing,
}))
vi.mock('@/features/workshop-calendar/Components/TimeOffDialog', () => ({ TimeOffDialog: nothing }))
vi.mock('@/features/calendar/Components/BookingDialog', () => ({ BookingDialog: nothing }))
vi.mock('@/features/calendar/Components/LinkedAppointment', () => ({ LinkedAppointment: nothing }))
vi.mock('@/features/calendar/Components/EventPeek', () => ({
  EventPeekProvider: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock('@/features/calendar/Components/CalendarEventList', () => ({ CalendarEventList: nothing }))
vi.mock('@/features/calendar/Components/CalendarSidebar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/calendar/Components/CalendarSidebar')>()),
  CalendarSidebar: nothing,
}))
vi.mock('@/features/calendar/Components/CalendarToolbar', () => ({
  CalendarToolbar: ({
    loading,
    onNext,
    onCreate,
  }: {
    loading: boolean
    onNext: () => void
    onCreate: (kind: string) => void
  }) => (
    <>
      <button type="button" onClick={onNext}>
        Next
      </button>
      <button type="button" onClick={() => onCreate('quote')}>
        New quote
      </button>
      {loading && <span>Loading</span>}
    </>
  ),
}))
vi.mock('@/features/calendar/Components/MonthView', () => ({
  MonthView: ({ eventsByDate }: { eventsByDate: Map<string, CalendarEvent[]> }) => (
    <ul>
      {[...eventsByDate.values()].flat().map((e) => (
        <li key={e.id}>{e.title}</li>
      ))}
    </ul>
  ),
}))
const createQuote = vi.hoisted(() => vi.fn())
vi.mock('@/features/quotes/Actions/quoteActions', () => ({ createQuote }))
vi.mock('@/features/quotes/Components/VehicleCombobox', () => ({ VehicleCombobox: nothing }))
vi.mock('@/features/quotes/Components/CustomerCombobox', () => ({ CustomerCombobox: nothing }))

import CalendarClient from '@/features/calendar/Components/CalendarClient'

const job = {
  id: 'job-1',
  title: 'Brake job',
  date: '2026-11-18',
  time: '09:00',
  type: 'service',
  status: 'scheduled',
} as CalendarEvent

async function show(props: Partial<Parameters<typeof CalendarClient>[0]> = {}) {
  await act(async () => {
    render(
      <CalendarClient
        initialEvents={[job]}
        initialRange={{ start: '2026-10-26', end: '2026-12-06' }}
        initialView="month"
        initialDate="2026-11-16"
        todayStr="2026-11-16"
        currencyCode="USD"
        messageChannels={['email']}
        {...props}
      />
    )
  })
}

const next = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  document.cookie = 'calendarPreferences=; path=/; max-age=0'
  window.localStorage.clear()
})

describe('a month that could not be loaded', () => {
  it('says so instead of "Nothing scheduled", stops loading, and can be tried again', async () => {
    getCalendarEvents.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await show()
    await next()

    expect(await screen.findByText('Could not load the calendar')).toBeInTheDocument()
    expect(screen.queryByText('Nothing scheduled')).toBeNull()
    expect(screen.queryByText('Loading')).toBeNull()

    getCalendarEvents.mockResolvedValueOnce({
      success: true,
      data: [{ ...job, id: 'job-2', title: 'Oil service', date: '2026-12-15' }],
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    })
    expect(await screen.findByText('Oil service')).toBeInTheDocument()
    expect(screen.queryByText('Could not load the calendar')).toBeNull()
  })

  it('says nothing about the month while it is still loading', async () => {
    getCalendarEvents.mockReturnValueOnce(new Promise(() => undefined))
    await show()
    await next()
    expect(screen.getByText('Loading')).toBeInTheDocument()
    expect(screen.queryByText('Nothing scheduled')).toBeNull()
  })
})

describe('a month with nothing shown', () => {
  it('says it is hidden when it is only switched off, and shows it again', async () => {
    await show({
      initialPreferences: { ...DEFAULT_CALENDAR_PREFERENCES, hiddenTypes: ['service'] },
    })
    expect(screen.getByText('Everything here is hidden')).toBeInTheDocument()
    expect(screen.queryByText('Brake job')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }))
    expect(screen.getByText('Brake job')).toBeInTheDocument()
    expect(screen.queryByText('Everything here is hidden')).toBeNull()
  })

  it('says nothing is scheduled when that is so', async () => {
    await show({ initialEvents: [] })
    expect(screen.getByText('Nothing scheduled')).toBeInTheDocument()
  })
})

describe('a quote made from the calendar', () => {
  it('gets the workshop’s usual period, not the selected day as its last', async () => {
    createQuote.mockResolvedValue({ success: true, data: { id: 'q-1' } })
    await show()
    fireEvent.click(screen.getByRole('button', { name: 'New quote' }))
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'New clutch' } })
    fireEvent.submit(screen.getByLabelText(/Title/).closest('form') as HTMLFormElement)
    await waitFor(() => expect(createQuote).toHaveBeenCalled())
    expect(createQuote.mock.calls[0][0].validUntil).toBeUndefined()
  })
})
