/**
 * @vitest-environment node
 *
 * An observation names the job it was seen on and the job that fixed it, and
 * shows those jobs' titles. Neither may be another workshop's job, and an
 * observation may not be moved onto another workshop's vehicle.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (run: (ctx: { organizationId: string }) => Promise<unknown>) => {
    try {
      return { success: true, data: await run({ organizationId: 'org-a' }) }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  },
}))

/** One row here and one in another workshop, found only by id and workshop together. */
const own = vi.hoisted(
  () => (mine: string) =>
    vi.fn(async ({ where }: { where: { id: string; organizationId: string } }) =>
      where.id === mine && where.organizationId === 'org-a' ? { id: mine } : null
    )
)
vi.mock('@/lib/db', () => ({
  db: {
    vehicle: { findFirst: own('car-a') },
    serviceRecord: { findFirst: own('job-a') },
    vehicleFinding: {
      findFirst: vi.fn(async () => ({ id: 'f1', vehicleId: 'car-a' })),
      create: vi.fn(async ({ data }) => ({ id: 'f2', ...data })),
      update: vi.fn(async ({ data }) => ({ id: 'f1', ...data })),
    },
  },
}))

import {
  createFinding,
  resolveFinding,
  updateFinding,
} from '@/features/vehicles/Actions/findingActions'
import { db } from '@/lib/db'

beforeEach(() => {
  vi.mocked(db.vehicleFinding.create).mockClear()
  vi.mocked(db.vehicleFinding.update).mockClear()
})

const seen = { vehicleId: 'car-a', description: 'Worn bush' }

describe('an observation', () => {
  it('is not saved with another workshop’s job or vehicle', async () => {
    for (const result of [
      await createFinding({ ...seen, serviceRecordId: 'job-b' }),
      await updateFinding({ id: 'f1', serviceRecordId: 'job-b' }),
      await updateFinding({ id: 'f1', vehicleId: 'car-b' }),
      await resolveFinding({ id: 'f1', resolvedServiceRecordId: 'job-b' }),
    ]) {
      expect(result.success).toBe(false)
    }
    expect(db.vehicleFinding.create).not.toHaveBeenCalled()
    expect(db.vehicleFinding.update).not.toHaveBeenCalled()
  })

  it('is saved with the workshop’s own, or with no job', async () => {
    for (const result of [
      await createFinding({ ...seen, serviceRecordId: 'job-a' }),
      await createFinding(seen),
      await updateFinding({ id: 'f1', ...seen, serviceRecordId: 'job-a' }),
      await resolveFinding({ id: 'f1', resolvedServiceRecordId: 'job-a' }),
      await resolveFinding({ id: 'f1' }),
    ]) {
      expect(result).toMatchObject({ success: true })
    }
  })
})
