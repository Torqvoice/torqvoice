/**
 * @vitest-environment node
 *
 * A note the desk wrote on a running clock ("warranty, bill the maker") is
 * still there once the clock is stopped, whoever stops it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const row = vi.hoisted(() => ({}) as Record<string, unknown>)

vi.mock('@/lib/notification-bus', () => ({ notificationBus: { emit: vi.fn() } }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }))
vi.mock('@/lib/db', () => ({
  db: {
    timeEntry: {
      findFirst: vi.fn(async () => ({ ...row })),
      // Prisma leaves alone what the update does not name.
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        for (const [key, value] of Object.entries(data)) if (value !== undefined) row[key] = value
        return { ...row }
      }),
    },
  },
}))

import { stopEntry, updateEntry } from '@/features/time-tracking/Lib/timeEntries'

const startedAt = new Date(Date.now() - 60 * 60_000)

beforeEach(() => {
  Object.assign(row, {
    id: 'clock-1',
    startedAt,
    endedAt: null,
    technicianId: 'tech-1',
    serviceRecordId: 'job-1',
    note: 'Warranty, bill the maker',
  })
})

const desk = { organizationId: 'org-1', id: 'clock-1', startedAt, editedByUserId: 'desk' }

describe('the note on a running clock', () => {
  it('stays when the technician stops it', async () => {
    await stopEntry({ organizationId: 'org-1', technicianIds: ['tech-1'] })
    expect(row).toMatchObject({ note: 'Warranty, bill the maker', durationMinutes: 60 })
  })

  it('stays when the desk stops it', async () => {
    await updateEntry({ ...desk, endedAt: new Date() })
    expect(row).toMatchObject({ note: 'Warranty, bill the maker', durationMinutes: 60 })
  })

  it('gives way to what the technician writes when stopping', async () => {
    await stopEntry({ organizationId: 'org-1', technicianIds: ['tech-1'], note: 'Done' })
    expect(row.note).toBe('Done')
  })

  it('goes when the desk empties it', async () => {
    await updateEntry({ ...desk, endedAt: null, note: '' })
    expect(row.note).toBeNull()
  })
})
