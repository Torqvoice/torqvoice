// @vitest-environment node
/**
 * The board's technician dialog writes rows that belong to one workshop and
 * may stand for one of its people. Ids come from the browser, so a row, a job
 * or a person of another workshop must come out of these writes untouched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({
    user: { id: 'owner', name: 'Owner', email: 'owner@example.com' },
    session: { token: 'browser-token' },
  })),
  getCachedMembership: vi.fn(async () => ({ organizationId: 'org-a', role: 'owner' })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/notification-bus', () => ({ notificationBus: { emit: vi.fn() } }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(async () => undefined) }))

const deleteSession = vi.hoisted(() => vi.fn(async (_token: string) => undefined))
vi.mock('@/lib/auth', () => ({
  auth: { $context: Promise.resolve({ internalAdapter: { deleteSession } }) },
}))

const s = vi.hoisted(() => ({
  technicians: [] as Record<string, unknown>[],
  jobs: [] as Record<string, unknown>[],
  members: [] as { userId: string; organizationId: string }[],
  clocks: [] as Record<string, unknown>[],
}))

vi.mock('@/lib/db', () => {
  const holds = (value: unknown, wanted: unknown): boolean => {
    if (!wanted || typeof wanted !== 'object') return value === wanted
    if ('not' in wanted) return value !== wanted.not
    if ('notIn' in wanted) return !(wanted.notIn as unknown[]).includes(value)
    return false
  }
  const matches = (row: Record<string, unknown>, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([key, wanted]) =>
      key === 'OR'
        ? (wanted as Record<string, unknown>[]).some((either) => matches(row, either))
        : holds(row[key], wanted)
    )
  const updateMany =
    (rows: () => Record<string, unknown>[]) =>
    async ({ where, data }: { where: Record<string, unknown>; data: object }) => {
      const hit = rows().filter((row) => matches(row, where))
      for (const row of hit) Object.assign(row, data)
      return { count: hit.length }
    }
  return {
    db: {
      user: { findUnique: vi.fn(async () => ({ isSuperAdmin: false })) },
      technician: {
        findFirst: vi.fn(
          async ({ where }: { where: Record<string, unknown> }) =>
            s.technicians.find((t) => matches(t, where)) ?? null
        ),
        findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
          s.technicians.filter((t) => matches(t, where))
        ),
        aggregate: vi.fn(async () => ({ _max: { sortOrder: 0 } })),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = { id: 'made', isActive: true, ...data }
          s.technicians.push(row)
          return row
        }),
        update: vi.fn(async () => ({})),
        updateMany: vi.fn(updateMany(() => s.technicians)),
      },
      serviceRecord: {
        updateMany: vi.fn(updateMany(() => s.jobs)),
        count: vi.fn(
          async ({ where }: { where: Record<string, unknown> }) =>
            s.jobs.filter((job) => matches(job, where)).length
        ),
      },
      timeEntry: {
        findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
          s.clocks.filter((clock) => matches(clock, where))
        ),
        updateMany: vi.fn(updateMany(() => s.clocks)),
      },
      organizationMember: {
        findFirst: vi.fn(
          async ({ where }: { where: Record<string, unknown> }) =>
            s.members.find((m) => matches(m, where)) ?? null
        ),
        count: vi.fn(async () => 0),
      },
      session: {
        findMany: vi.fn(async () => [
          { token: 'browser-token', organizationId: null },
          { token: 'phone-token', organizationId: 'org-a' },
        ]),
      },
      technicianLoginCode: { deleteMany: vi.fn() },
      technicianSetupCode: { deleteMany: vi.fn() },
      pushDevice: { updateMany: vi.fn() },
      $transaction: vi.fn(async () => []),
    },
  }
})

import {
  assignTechToUnassignedWorkOrders,
  countUnassignedWorkOrders,
  createTechnician,
  deleteTechnician,
  updateTechnician,
} from '@/features/workboard/Actions/technicianActions'

beforeEach(() => {
  vi.clearAllMocks()
  s.technicians = [
    { id: 'own', name: 'Kim', userId: 'owner', organizationId: 'org-a', isActive: true },
    { id: 'sam', name: 'Sam', userId: 'sam', organizationId: 'org-a', isActive: true },
    { id: 'theirs', name: 'Robin', userId: null, organizationId: 'org-b', isActive: true },
  ]
  s.clocks = []
  s.jobs = [
    { id: 'job-a', technicianId: 'sam', techName: 'Sam', organizationId: 'org-a' },
    { id: 'job-b', technicianId: 'theirs', techName: 'Robin', organizationId: 'org-b' },
  ]
  // Sam has left the team; the row is still on the board.
  s.members = [
    { userId: 'owner', organizationId: 'org-a' },
    { userId: 'alex', organizationId: 'org-a' },
    { userId: 'stranger', organizationId: 'org-b' },
  ]
})

const NOT_A_MEMBER = 'That person is not a member of this workshop.'

describe('renaming a technician', () => {
  it('leaves another workshop’s technician and their jobs alone', async () => {
    const result = await updateTechnician({ id: 'theirs', name: 'Renamed' })
    expect(result.success).toBe(false)
    expect(s.jobs.find((j) => j.id === 'job-b')?.techName).toBe('Robin')
    expect(s.technicians.find((t) => t.id === 'theirs')?.name).toBe('Robin')
  })

  it('renames the jobs of a technician here, also one whose account has left the team', async () => {
    // The dialog sends the account back as it found it.
    const result = await updateTechnician({ id: 'sam', name: 'Samuel', userId: 'sam' })
    expect(result.success).toBe(true)
    expect(s.jobs.find((j) => j.id === 'job-a')?.techName).toBe('Samuel')
  })
})

describe('linking a technician to an account', () => {
  it('refuses somebody who is not a member of the workshop', async () => {
    expect(await updateTechnician({ id: 'sam', userId: 'stranger' })).toMatchObject({
      success: false,
      error: NOT_A_MEMBER,
    })
    expect(await createTechnician({ name: 'New', userId: 'stranger' })).toMatchObject({
      success: false,
      error: NOT_A_MEMBER,
    })
    expect(s.technicians).toHaveLength(3)
    expect(s.technicians.find((t) => t.id === 'sam')?.userId).toBe('sam')
  })

  it('takes a member, and a technician without an account', async () => {
    expect((await updateTechnician({ id: 'sam', userId: 'alex' })).success).toBe(true)
    expect((await createTechnician({ name: 'Apprentice' })).success).toBe(true)
  })
})

describe('removing a technician', () => {
  it('signs your own phone out, not the browser you are standing in', async () => {
    const result = await deleteTechnician('own')
    expect(result.success).toBe(true)
    expect(deleteSession.mock.calls).toEqual([['phone-token']])
  })

  it('ends every session of somebody else', async () => {
    await deleteTechnician('sam')
    expect(deleteSession).toHaveBeenCalledTimes(2)
  })

  it('stops the clock they left running, with the time they worked', async () => {
    const running = (id: string, technicianId: string) => ({
      id,
      technicianId,
      organizationId: 'org-a',
      startedAt: new Date(Date.now() - 90 * 60_000),
      endedAt: null,
      durationMinutes: null,
    })
    s.clocks = [running('sams', 'sam'), running('kims', 'own')]

    await deleteTechnician('sam')

    const sams = s.clocks.find((clock) => clock.id === 'sams')
    expect(sams?.endedAt).toBeInstanceOf(Date)
    expect(sams?.durationMinutes).toBe(90)
    expect(s.clocks.find((clock) => clock.id === 'kims')?.endedAt).toBeNull()
  })
})

describe('putting a new default technician on the jobs that have nobody', () => {
  const job = (id: string, more: object) => ({
    id,
    technicianId: null,
    techName: null,
    status: 'pending',
    organizationId: 'org-a',
    ...more,
  })

  it('takes the open ones only, and leaves a name typed by hand', async () => {
    s.jobs = [
      job('open', {}),
      job('emptied', { status: 'waiting-parts', techName: '' }),
      job('finished', { status: 'completed' }),
      job('called-off', { status: 'cancelled' }),
      job('typed', { techName: 'Uncle Bob' }),
      job('taken', { technicianId: 'own', techName: 'Kim' }),
      job('elsewhere', { organizationId: 'org-b' }),
    ]

    expect(await countUnassignedWorkOrders()).toMatchObject({ success: true, data: { count: 2 } })
    expect(await assignTechToUnassignedWorkOrders('sam')).toMatchObject({
      success: true,
      data: { updated: 2 },
    })
    expect(s.jobs.filter((j) => j.technicianId === 'sam').map((j) => j.id)).toEqual([
      'open',
      'emptied',
    ])
    expect(s.jobs.find((j) => j.id === 'typed')?.techName).toBe('Uncle Bob')
  })
})
