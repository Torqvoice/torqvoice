/**
 * The page behind a reminder's booking link, on a customer's phone: nothing is
 * lost to a tap made to have a look, and what happened is said in words.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const actions = vi.hoisted(() => ({
  getBookingPage: vi.fn(),
  bookInspectionTime: vi.fn(),
  cancelInspectionBooking: vi.fn(),
}))
vi.mock('@/features/inspection-reminders/Actions/bookingActions', () => actions)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { BookingClient } from '@/app/(public)/b/[token]/booking-client'
import type { BookingPage } from '@/features/inspection-reminders/Actions/bookingActions'

const FIRST = '2026-12-02T08:00:00.000Z'
const OPEN: BookingPage = {
  state: 'open',
  workshop: { name: 'Egeland Auto', logoUrl: null, phone: '+47 12345678', address: 'Main St 1' },
  vehicle: { label: '2019 Volvo V90', licensePlate: 'EV11223' },
  dueAt: '2026-12-20T00:00:00.000Z',
  expiresAt: '2026-12-27T00:00:00.000Z',
  bookingMode: 'direct',
  durationMinutes: 60,
  timeZone: 'Europe/Oslo',
  booking: null,
  lostBooking: false,
  canRebook: true,
  days: [{ date: '2026-12-02', status: 'open', starts: [FIRST] }],
  firstStart: FIRST,
}
const BOOKED: BookingPage = {
  ...OPEN,
  state: 'booked',
  booking: {
    start: FIRST,
    end: '2026-12-02T09:00:00.000Z',
    pendingApproval: false,
    canCancel: true,
  },
  days: [],
  firstStart: null,
}

const show = (page: BookingPage) => render(<BookingClient token="tok" initial={page} />)
const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  vi.resetAllMocks()
})

describe('the booking page', () => {
  it('asks before a booked time is given up', async () => {
    actions.cancelInspectionBooking.mockResolvedValue({ ok: true })
    actions.getBookingPage.mockResolvedValue(OPEN)
    show(BOOKED)

    click(/Change or cancel/)
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(actions.cancelInspectionBooking).not.toHaveBeenCalled()

    click(/Yes/)
    await waitFor(() => expect(actions.cancelInspectionBooking).toHaveBeenCalledWith('tok'))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
  })

  it('keeps the time when the customer only wanted to look', () => {
    show(BOOKED)
    click(/Change or cancel/)
    click(/Keep/)
    expect(actions.cancelInspectionBooking).not.toHaveBeenCalled()
  })

  it('offers no cancelling once the workshop has started', () => {
    show({ ...BOOKED, booking: { ...BOOKED.booking!, canCancel: false } })
    expect(screen.queryByRole('button', { name: /Change or cancel/ })).toBeNull()
    expect(screen.getByRole('link', { name: /12345678/ })).toBeInTheDocument()
  })

  it('says that somebody else took the time, and shows the times left', async () => {
    actions.bookInspectionTime.mockResolvedValue({ ok: false, reason: 'taken' })
    const later = '2026-12-02T09:00:00.000Z'
    actions.getBookingPage.mockResolvedValue({
      ...OPEN,
      firstStart: later,
      days: [{ date: '2026-12-02', status: 'open', starts: [later] }],
    })
    show(OPEN)
    click(/9:00/)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/taken/i)))
    expect(await screen.findByRole('button', { name: /10:00/ })).toBeInTheDocument()
  })

  it('does not report a failure when the booking went through on a weak signal', async () => {
    actions.bookInspectionTime.mockRejectedValue(new Error('Failed to fetch'))
    actions.getBookingPage.mockResolvedValue(BOOKED)
    show(OPEN)
    click(/9:00/)
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('tells a customer whose booking is gone that there is none', () => {
    const { rerender } = show(OPEN)
    expect(screen.queryByText(/no time booked now/i)).toBeNull()
    rerender(<BookingClient key="lost" token="tok" initial={{ ...OPEN, lostBooking: true }} />)
    expect(screen.getByText(/no time booked now/i)).toBeInTheDocument()
  })
})
