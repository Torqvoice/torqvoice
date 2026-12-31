/**
 * A calendar left open on the front desk, watched from a browser in another
 * time zone than the workshop: "now" and "today" are the workshop's, and
 * today moves on by itself when the workshop's day does.
 */

import { act, render, screen } from '@testing-library/react'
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
import { HOUR_PX } from '@/features/calendar/Components/TimeGridView'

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
  vi.useFakeTimers()
  // 23:58 on Wednesday 30 December in Dubai; 19:58 UTC.
  vi.setSystemTime(new Date('2026-12-30T19:58:00Z'))
  getCalendarEvents.mockReset().mockResolvedValue({ success: true, data: [] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function open(date = '2026-12-30') {
  render(
    <DateSettingsProvider timezone="Asia/Dubai" timeFormat="24h">
      <CalendarClient
        initialEvents={[]}
        initialRange={{ start: '2026-11-30', end: '2027-01-10' }}
        initialView="day"
        initialDate={date}
        todayStr="2026-12-30"
        currencyCode="AED"
        messageChannels={[]}
      />
    </DateSettingsProvider>
  )
}

describe('a calendar left open', () => {
  it('draws the now line on the workshop clock, not the browser one', () => {
    open()
    const top = Number.parseFloat(screen.getByTestId('timegrid-now').style.top)
    expect(top / HOUR_PX).toBeCloseTo(23 + 58 / 60, 2)
  })

  it('moves on to the new day when the workshop does, and reads it again', async () => {
    open()
    expect(screen.getByRole('heading')).toHaveTextContent('Wednesday, December 30, 2026')

    await act(() => vi.advanceTimersByTimeAsync(3 * 60_000))

    expect(screen.getByRole('heading')).toHaveTextContent('Thursday, December 31, 2026')
    const top = Number.parseFloat(screen.getByTestId('timegrid-now').style.top)
    expect(top / HOUR_PX).toBeLessThan(0.1)
    expect(getCalendarEvents).toHaveBeenCalled()
  })

  it('leaves somebody who is looking at another day where they are', async () => {
    open('2027-01-04')
    await act(() => vi.advanceTimersByTimeAsync(3 * 60_000))
    expect(screen.getByRole('heading')).toHaveTextContent('Monday, January 4, 2027')
  })
})
