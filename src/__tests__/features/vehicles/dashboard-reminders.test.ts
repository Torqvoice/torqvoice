/**
 * @vitest-environment node
 *
 * The dashboard shows ten reminders, soonest first. One set for a mileage has
 * no date and sorts last, so in a workshop with ten dated reminders it never
 * showed, however far past its mileage the vehicle was.
 */
import { beforeEach, expect, it, vi } from 'vitest'

const reached = vi.hoisted(() => ({ ids: [] as string[] }))
vi.mock('@/features/vehicles/Lib/mileageReminders.server', () => ({
  mileageReachedReminderIds: async () => reached.ids,
}))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (run: (ctx: { organizationId: string }) => Promise<unknown>) => ({
    success: true,
    data: await run({ organizationId: 'org-a' }),
  }),
}))
vi.mock('@/lib/db', () => ({ db: { reminder: { findMany: vi.fn() } } }))

import { getUpcomingReminders } from '@/features/vehicles/Actions/dashboardActions'
import { db } from '@/lib/db'

const DAY = 86_400_000
type Row = { id: string; dueDate: Date | null }
const overdue: Row = { id: 'overdue', dueDate: new Date(Date.now() - DAY) }
const later: Row[] = Array.from({ length: 12 }, (_, i) => ({
  id: `later-${i}`,
  dueDate: new Date(Date.now() + (i + 1) * 30 * DAY),
}))
const oil: Row = { id: 'oil', dueDate: null }

beforeEach(() => {
  reached.ids = []
  vi.mocked(db.reminder.findMany).mockImplementation((async (args: {
    where: { id?: { in: string[] } }
    take?: number
  }) => {
    const rows = [overdue, ...later, oil]
    const wanted = args.where.id?.in
    return wanted ? rows.filter((r) => wanted.includes(r.id)) : rows.slice(0, args.take)
  }) as never)
})

const shown = async () => (await getUpcomingReminders()).data?.map((r) => r.id)

it('shows a reminder whose mileage is reached after the overdue ones and before the rest', async () => {
  reached.ids = ['oil']
  const ids = await shown()
  expect(ids?.slice(0, 3)).toEqual(['overdue', 'oil', 'later-0'])
  expect(ids).toHaveLength(10)
})

it('shows the soonest ten when no mileage is reached', async () => {
  expect(await shown()).toEqual(['overdue', ...later.slice(0, 9).map((r) => r.id)])
})
