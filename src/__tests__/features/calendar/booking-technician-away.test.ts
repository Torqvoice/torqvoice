/**
 * A booked job and the technician it lands on. In a shop with bays the job
 * goes to the workshop's default technician beside its bay, without anybody
 * choosing them, so somebody on leave must not get it in silence.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => ({
  getCachedSession: vi.fn(),
  getCachedMembership: vi.fn(),
}))
vi.mock('@/lib/cached-session', () => session)
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Asia/Dubai' }))
const loadBookingContext = vi.hoisted(() => vi.fn())
vi.mock('@/features/workboard/Lib/bookings', () => ({ loadBookingContext }))
const bookingResources = vi.hoisted(() => vi.fn())
vi.mock('@/features/inspection-reminders/Lib/booking', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/inspection-reminders/Lib/booking')>()),
  bookingResources,
}))
const db = vi.hoisted(() => ({
  $queryRaw: async () => [],
  $executeRaw: vi.fn(),
  user: { findUnique: vi.fn() },
  auditLog: { create: vi.fn() },
  vehicle: { findFirst: vi.fn() },
  appSetting: { findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  organization: { findUnique: vi.fn() },
  technician: { findFirst: vi.fn() },
  workBay: { findFirst: vi.fn() },
  serviceRecord: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  appointment: { findFirst: vi.fn() },
  appointmentNotification: { findMany: vi.fn() },
  $transaction: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ db }))

import { createBookingOnce } from '@/features/calendar/Actions/createBooking'
import { updateBooking } from '@/features/calendar/Actions/updateBooking'
import type { SaveBookingInput } from '@/features/calendar/Schema/bookingSchema'

const NAMES: Record<string, string> = { jake: 'Jake Wilson', sara: 'Sara Lind' }

/** Jake's leave: all of Monday 4 to Friday 8 January 2027 in Dubai (UTC+4). */
const jakeOnLeave = {
  id: 'absence:1',
  kind: 'absence',
  label: 'holiday',
  start: new Date('2027-01-03T20:00:00Z'),
  end: new Date('2027-01-08T20:00:00Z'),
  technicianId: 'jake',
  workBayId: null,
}

const booking = (overrides: Partial<SaveBookingInput> = {}): SaveBookingInput => ({
  kind: 'workOrder',
  token: 'a3f1c2d4e5f60718293a4b5c6d7e8f90',
  title: 'Brakes',
  vehicleId: 'veh-1',
  work: 'Brakes',
  startDate: '2027-01-05',
  startTime: '09:00',
  endDate: '2027-01-05',
  endTime: '10:00',
  notifications: [],
  ...overrides,
})

beforeEach(() => {
  vi.resetAllMocks()
  session.getCachedSession.mockResolvedValue({ user: { id: 'user-1', email: 'o@example.com' } })
  session.getCachedMembership.mockResolvedValue({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  })
  db.user.findUnique.mockResolvedValue({ isSuperAdmin: false, name: 'Kari' })
  db.auditLog.create.mockResolvedValue({})
  db.appSetting.findMany.mockResolvedValue([{ key: 'workshop.defaultTechnicianId', value: 'jake' }])
  db.appSetting.findUnique.mockResolvedValue({ value: 'jake' })
  db.organization.findUnique.mockResolvedValue({ name: 'Test Shop' })
  db.technician.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) =>
    NAMES[where.id] ? { id: where.id, name: NAMES[where.id] } : null
  )
  db.workBay.findFirst.mockResolvedValue({ id: 'bay-1' })
  db.vehicle.findFirst.mockResolvedValue({ id: 'veh-1', customerId: null, customer: null })
  db.serviceRecord.findFirst.mockResolvedValue(null)
  db.appointment.findFirst.mockResolvedValue(null)
  db.serviceRecord.create.mockResolvedValue({ id: 'job-1' })
  db.serviceRecord.update.mockResolvedValue({
    id: 'job-1',
    vehicleId: 'veh-1',
    invoiceNumber: '2027-1001',
  })
  db.appointmentNotification.findMany.mockResolvedValue([])
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db))
  bookingResources.mockResolvedValue([{ workBayId: 'bay-1' }])
  loadBookingContext.mockResolvedValue({ bookings: [jakeOnLeave], hours: {} })
})

const created = () => db.serviceRecord.create.mock.calls[0][0].data

describe('booking a job while the default technician is on leave', () => {
  it('gives the job to nobody and says who is away', async () => {
    const result = await createBookingOnce(booking())

    expect(result.success).toBe(true)
    expect(created().workBayId).toBe('bay-1')
    expect(created().technicianId).toBeUndefined()
    // Nor does the list name whoever sat at the desk as the technician.
    expect(created().techName).toBeUndefined()
    expect(result.data).toMatchObject({ overbooked: false, technicianAway: 'Jake Wilson' })
  })

  it('gives it to them as before on a day they are in', async () => {
    const result = await createBookingOnce(
      booking({ startDate: '2027-01-11', endDate: '2027-01-11' })
    )

    expect(created()).toMatchObject({ technicianId: 'jake', techName: 'Jake Wilson' })
    expect(result.data).not.toHaveProperty('technicianAway', expect.any(String))
  })
})

/** A booked job on Monday 11 January, 09:00 to 10:00 in Dubai, with Jake. */
const jakesJob = (overrides: Record<string, unknown> = {}) => ({
  id: 'job-1',
  status: 'scheduled',
  invoiceNumber: '2027-1001',
  vehicleId: 'veh-1',
  customerId: null,
  startDateTime: new Date('2027-01-11T05:00:00Z'),
  endDateTime: new Date('2027-01-11T06:00:00Z'),
  technicianId: 'jake',
  technician: { name: 'Jake Wilson' },
  workBayId: 'bay-1',
  concerns: [
    {
      description: 'Brakes',
      cause: null,
      correction: null,
      confirmation: null,
      confirmedAt: null,
      _count: { findings: 0, attachments: 0 },
    },
  ],
  ...overrides,
})

describe('moving a booked job into its technician’s leave', () => {
  it('leaves the job with them, and says they are away', async () => {
    db.serviceRecord.findFirst.mockResolvedValue(jakesJob())

    const result = await updateBooking(booking({ id: 'job-1', token: undefined }))

    expect(result.success).toBe(true)
    expect(db.serviceRecord.update.mock.calls[0][0].data).not.toHaveProperty('technicianId')
    expect(result.data).toMatchObject({ overbooked: false, technicianAway: 'Jake Wilson' })
  })
})

describe('moving a booked job in a workshop without bays', () => {
  it('names the technician it goes to when its own is taken then', async () => {
    bookingResources.mockResolvedValue([{ technicianId: 'jake' }, { technicianId: 'sara' }])
    db.serviceRecord.findFirst.mockResolvedValue(jakesJob({ workBayId: null }))

    const result = await updateBooking(booking({ id: 'job-1', token: undefined }))

    expect(result.success).toBe(true)
    // The work order list, the dashboard and the search read the name beside the id.
    expect(db.serviceRecord.update.mock.calls[0][0].data).toMatchObject({
      technicianId: 'sara',
      techName: 'Sara Lind',
    })
  })
})
