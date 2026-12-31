/**
 * The list of sent reminders counts the cars that are booked in. A booking the
 * customer cancelled again is not one: the campaign's own page never counted
 * it, and the list used to say one more.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/cached-session', () => ({
  getCachedSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'desk@example.com' } })),
  getCachedMembership: vi.fn(async () => ({
    organizationId: 'org-1',
    role: 'owner',
    roleId: null,
    customRole: null,
  })),
}))
const day = (n: number) => new Date(Date.UTC(2026, 8, n, 10))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: vi.fn(async () => ({ isSuperAdmin: false })) },
    inspectionReminderCampaign: {
      // Answers with the columns the query asked for, as the database does.
      findMany: vi.fn(async ({ select }: { select: { sends: { select: object } } }) => [
        {
          id: 'camp-1',
          createdAt: day(1),
          windowDays: 60,
          channel: 'sms',
          recipientCount: 3,
          status: 'sent',
          sends: [
            { bookedAt: day(2), cancelledAt: null, scheduledMessage: null },
            { bookedAt: day(2), cancelledAt: day(3), scheduledMessage: null },
            { bookedAt: null, cancelledAt: null, scheduledMessage: null },
          ].map((send) =>
            Object.fromEntries(
              Object.entries(send).filter(([column]) => column in select.sends.select)
            )
          ),
        },
      ]),
    },
  },
}))

import { listInspectionReminderCampaigns } from '@/features/inspection-reminders/Actions/inspectionReminderActions'

describe('the number of cars booked from a reminder', () => {
  it('leaves out the customer who cancelled again', async () => {
    const list = await listInspectionReminderCampaigns()
    expect(list.data?.[0]).toMatchObject({ recipients: 3, booked: 1 })
  })
})
