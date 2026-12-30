// @vitest-environment node
/**
 * A scheduled message that fails while nobody is looking. The reason was kept
 * under "Failed" on the Scheduled tab and nowhere else, so the workshop
 * believed the customer had been told.
 */
import { beforeEach, expect, it, vi } from 'vitest'

const { db, notify, dispatch } = vi.hoisted(() => ({
  db: {
    scheduledMessage: { findMany: vi.fn(), updateMany: vi.fn() },
    appSetting: { findMany: vi.fn() },
  },
  notify: vi.fn(),
  dispatch: vi.fn(),
}))
vi.unmock('next-intl')
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Europe/Oslo' }))
vi.mock('@/features/scheduled-messages/Lib/dispatchScheduledMessage', () => ({
  dispatchScheduledMessage: dispatch,
  nextSendAt: (_: Date, frequency: string) =>
    frequency === 'once' ? null : new Date('2026-06-04T07:00:00Z'),
}))

import { processDueMessages } from '@/lib/cron/scheduled-messages'

const NOW = new Date('2026-05-04T07:00:10Z')
const due = (id: string, over: object = {}) => ({
  id,
  status: 'scheduled',
  channel: 'sms',
  subject: null,
  body: 'Your car is ready',
  recipient: null,
  organizationId: 'org_1',
  customerId: `cust_${id}`,
  vehicleId: null,
  sendAt: new Date('2026-05-04T07:00:00Z'),
  frequency: 'once',
  endDate: null,
  runCount: 0,
  customer: { name: `Customer ${id}` },
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  db.scheduledMessage.updateMany.mockResolvedValue({ count: 1 })
  db.appSetting.findMany.mockResolvedValue([{ key: 'workshop.locale', value: 'en' }])
  dispatch.mockRejectedValue(new Error('No phone number for this message'))
})

it('says in the bell who did not get it, and leads to the failed ones', async () => {
  db.scheduledMessage.findMany.mockResolvedValue([due('1')])
  await processDueMessages(NOW)
  expect(notify).toHaveBeenCalledTimes(1)
  expect(notify.mock.calls[0][0]).toMatchObject({
    organizationId: 'org_1',
    title: 'A message was not sent',
    message: 'Customer 1: Your car is ready',
    entityUrl: '/messages?tab=scheduled&show=failed',
  })
})

it('says it once for a whole campaign, and to each workshop about its own', async () => {
  db.scheduledMessage.findMany.mockResolvedValue([
    ...['1', '2', '3', '4'].map((id) => due(id)),
    due('5', { organizationId: 'org_2' }),
  ])
  await processDueMessages(NOW)
  expect(notify).toHaveBeenCalledTimes(2)
  expect(notify.mock.calls[0][0]).toMatchObject({
    organizationId: 'org_1',
    title: '4 messages were not sent',
    message: 'Customer 1, Customer 2, Customer 3 …',
  })
  expect(notify.mock.calls[1][0]).toMatchObject({
    organizationId: 'org_2',
    message: 'Customer 5: Your car is ready',
  })
})

it('says it too when the server was down past the time', async () => {
  db.scheduledMessage.findMany.mockResolvedValue([
    due('1', { sendAt: new Date('2026-05-01T07:00:00Z') }),
  ])
  await processDueMessages(NOW)
  expect(dispatch).not.toHaveBeenCalled()
  expect(notify).toHaveBeenCalledTimes(1)
})

it('leads to the upcoming ones for a repeating message, which stays there', async () => {
  db.scheduledMessage.findMany.mockResolvedValue([due('1', { frequency: 'monthly' })])
  await processDueMessages(NOW)
  expect(notify.mock.calls[0][0].entityUrl).toBe('/messages?tab=scheduled')
})

it('stays quiet when everything went out', async () => {
  dispatch.mockResolvedValue(undefined)
  db.scheduledMessage.findMany.mockResolvedValue([due('1')])
  expect(await processDueMessages(NOW)).toBe(1)
  expect(notify).not.toHaveBeenCalled()
})
