/**
 * The dashboard's list of cars due for service reads the same reading the
 * car's own page does. It used to go by the estimate from past jobs alone, so
 * a car whose reading had just been typed in could be overdue on its own page
 * and missing from the list.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/with-auth', () => ({
  withAuth: async (run: (ctx: { organizationId: string }) => Promise<unknown>) => ({
    success: true,
    data: await run({ organizationId: 'org-a' }),
  }),
}))
vi.mock('@/lib/db', async () => {
  const { SETTING_KEYS } = await import('@/features/settings/Schema/settingsSchema')
  return {
    db: {
      appSetting: {
        findMany: vi.fn(async () => [
          { key: SETTING_KEYS.PREDICTED_MAINTENANCE_ENABLED, value: 'true' },
          { key: SETTING_KEYS.MAINTENANCE_SERVICE_INTERVAL, value: '15000' },
          { key: SETTING_KEYS.MAINTENANCE_APPROACHING_THRESHOLD, value: '1000' },
        ]),
      },
      vehicle: { findMany: vi.fn(), findFirst: vi.fn() },
      serviceRecord: { findMany: vi.fn() },
    },
  }
})

import { db } from '@/lib/db'
import {
  getVehiclePredictedMileage,
  getVehiclesDueForService,
} from '@/features/vehicles/Actions/predictedMaintenanceActions'

// Ten a day between the two jobs, so about 1,000 since the last one.
const JOBS = [
  { serviceDate: new Date('2025-06-01'), startDateTime: null, mileage: 37_000 },
  { serviceDate: new Date('2026-06-01'), startDateTime: null, mileage: 40_650 },
]

function car(mileage: number, jobs: object[] = JOBS) {
  const vehicle = { id: 'v1', make: 'Volvo', model: 'V70', year: 2012, licensePlate: 'EK 1' }
  vi.mocked(db.vehicle.findMany).mockResolvedValue([
    { ...vehicle, mileage, serviceRecords: jobs },
  ] as never)
  vi.mocked(db.vehicle.findFirst).mockResolvedValue({ mileage } as never)
  vi.mocked(db.serviceRecord.findMany).mockResolvedValue(jobs as never)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-09T12:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

it('lists a car whose own reading is past the interval, with the number its page shows', async () => {
  car(58_000)
  const { data } = await getVehiclesDueForService()
  expect(data).toHaveLength(1)
  expect(data?.[0]).toMatchObject({
    status: 'overdue',
    predictedMileage: 58_000,
    mileageSinceLastService: 17_350,
  })
  const page = await getVehiclePredictedMileage('v1')
  expect(page.data?.predictedMileage).toBe(data?.[0].predictedMileage)
})

it('leaves out a car that has not driven far', async () => {
  car(41_000)
  expect((await getVehiclesDueForService()).data).toEqual([])
})

// A job booked for a time has a start; one just written down has only its
// date. The database hands over the first kind before the second.
it('reads the jobs by date when only some of them were booked for a time', async () => {
  const booked = {
    serviceDate: new Date('2026-05-01'),
    startDateTime: new Date('2026-06-01T08:00:00Z'),
    mileage: 40_650,
  }
  car(58_000, [booked, JOBS[0]])
  const page = await getVehiclePredictedMileage('v1')
  expect(page.data).toMatchObject({ predictedMileage: 58_000, lastServiceMileage: 40_650 })
  const { data } = await getVehiclesDueForService()
  expect(data).toMatchObject([{ status: 'overdue', lastServiceMileage: 40_650 }])
})
