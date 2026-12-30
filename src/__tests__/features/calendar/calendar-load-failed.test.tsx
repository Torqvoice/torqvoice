/**
 * The calendar with days it could not read, because the connection was gone
 * or the server was restarting. An empty month there would be an invitation
 * to book on top of what is already in it.
 */

import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/calendar',
}))
vi.mock('@/components/confirm-dialog', () => ({ useConfirm: () => vi.fn() }))
const getCalendarEvents = vi.hoisted(() => vi.fn())
vi.mock('@/features/calendar/Actions/calendarActions', () => ({ getCalendarEvents }))
vi.mock('@/features/calendar/Components/BookingDialog', () => ({ BookingDialog: () => null }))
vi.mock('@/features/calendar/Components/EventContextMenu', () => ({
  EventContextMenu: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock('@/features/vehicles/Components/ReminderFormDialog', () => ({
  ReminderFormDialog: () => null,
}))
vi.mock('@/features/quotes/Components/NewQuoteDialog', () => ({ NewQuoteDialog: () => null }))
vi.mock('@/features/scheduled-messages/Components/ScheduleMessageDialog', () => ({
  ScheduleMessageDialog: () => null,
}))
vi.mock('@/features/workshop-calendar/Components/TimeOffDialog', () => ({
  TimeOffDialog: () => null,
}))
vi.mock('@/features/workshop-calendar/Actions/absenceActions', () => ({ listAbsences: vi.fn() }))
vi.mock('@/components/vehicle-picker-dialog', () => ({ VehiclePickerDialog: () => null }))
vi.mock('@/components/booking-launcher', () => ({ BOOKING_SAVED_EVENT: 'booking-saved' }))
vi.mock('@/features/shortcuts/Components/ShortcutsProvider', () => ({
  useShortcut: () => undefined,
  useShortcutLabel: () => null,
}))
vi.mock('@/features/calendar/Components/CalendarSidebar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/calendar/Components/CalendarSidebar')>()),
  CalendarSidebar: () => null,
}))
vi.mock('@/features/calendar/Components/CalendarToolbar', () => ({
  CalendarToolbar: ({ title, loading }: { title: string; loading: boolean }) => (
    <h1 data-loading={loading}>{title}</h1>
  ),
}))
vi.mock('@/features/calendar/Components/useDayFormatter', () => ({
  useDayFormatter: () => ({
    dateTime: (date: Date, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-US', options).format(date),
  }),
}))

import { DateSettingsProvider } from '@/components/date-settings-context'
import CalendarClient from '@/features/calendar/Components/CalendarClient'

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        return undefined
      }
      unobserve() {
        return undefined
      }
      disconnect() {
        return undefined
      }
    }
  )
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  // A day with no height folds every booking into "more"; jsdom lays nothing out.
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 200,
  })
  vi.useFakeTimers()
  // 23:58 on Wednesday 30 December in Dubai; 19:58 UTC.
  vi.setSystemTime(new Date('2026-12-30T19:58:00Z'))
  getCalendarEvents.mockReset().mockResolvedValue({ success: true, data: [] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function openFebruary() {
  render(
    <DateSettingsProvider timezone="Asia/Dubai" timeFormat="24h">
      <CalendarClient
        initialEvents={[]}
        initialRange={{ start: '2026-11-30', end: '2027-01-10' }}
        initialView="month"
        initialDate="2027-02-10"
        todayStr="2026-12-30"
        currencyCode="AED"
        messageChannels={[]}
      />
    </DateSettingsProvider>
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
}

const booking = {
  id: 'appt-1',
  title: 'Test drive',
  date: '2027-02-10',
  time: '09:00',
  endTime: '10:00',
  type: 'appointment',
  status: 'booked',
  vehicleId: null,
  vehicleLabel: '',
  customerName: null,
  invoiceNumber: null,
  amount: null,
}

describe('a month that could not be loaded', () => {
  it.each([
    ['the connection is gone', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server refuses', () => Promise.resolve({ success: false, error: 'Nope' })],
  ])('says so instead of "Nothing scheduled" when %s', async (_why, answer) => {
    getCalendarEvents.mockImplementation(answer)
    await openFebruary()

    expect(screen.queryByText('Nothing scheduled')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The calendar could not be loaded. Bookings may be missing.'
    )
    // And it is not still pretending to load.
    expect(screen.getByRole('heading')).toHaveAttribute('data-loading', 'false')

    getCalendarEvents.mockResolvedValue({ success: true, data: [booking] })
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('Test drive')).toBeInTheDocument()
  })

  it('still says nothing is scheduled in a month that was read and is empty', async () => {
    await openFebruary()
    expect(screen.getByText('Nothing scheduled')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
