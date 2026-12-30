// @vitest-environment node
/**
 * A scheduled message goes out once, however many hands reach for it.
 *
 * Two hundred due messages sent one by one take longer than the minute to the
 * next tick. Each was marked sent only after its own send, so the next tick
 * read the rest as still due and the customer got them twice; and one
 * cancelled while the batch ran went out all the same.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = {
  id: string
  status: string
  sendAt: Date
  frequency: string
  endDate: Date | null
  runCount: number
  errorMessage: string | null
  sentAt: Date | null
  lastRunAt: Date | null
} & Record<string, unknown>

const store = vi.hoisted(() => ({ rows: new Map<string, unknown>() }))
const rows = store.rows as Map<string, Row>
/** Runs right after a change is written, where another request could come in. */
const onUpdate = vi.hoisted(() => ({ current: undefined as (() => void) | undefined }))

const same = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b
/** The rows a where names, by the plain values in it. */
const matching = (where: Record<string, unknown>) =>
  [...rows.values()].filter((row) =>
    Object.entries(where).every(([key, value]) =>
      key === 'sendAt' && !(value instanceof Date)
        ? row.sendAt <= (value as { lte: Date }).lte
        : same(row[key], value)
    )
  )

vi.mock('@/lib/db', () => ({
  db: {
    scheduledMessage: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        matching(where).map((row) => ({ ...row })),
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const [row] = matching(where)
        return row ? { ...row } : null
      },
      updateMany: async (query: { where: Record<string, unknown>; data: object }) => {
        const found = matching(query.where)
        for (const row of found) Object.assign(row, query.data)
        onUpdate.current?.()
        return { count: found.length }
      },
      update: async (query: { where: { id: string }; data: object }) =>
        Object.assign(rows.get(query.where.id) as Row, query.data),
      create: async ({ data }: { data: object }) => {
        const row = { id: 'made', status: 'scheduled', runCount: 0, endDate: null, ...data } as Row
        rows.set(row.id, row)
        return { ...row }
      },
    },
    tireSet: {
      findFirst: async () => ({
        id: 'set_1',
        reference: null,
        customerId: 'cust_1',
        vehicleId: null,
        customer: { email: 'kari@example.com', phone: null, telegramChatId: null },
      }),
    },
  },
}))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: object) => Promise<unknown>) => {
    try {
      return { success: true, data: await fn({ organizationId: 'org_1', userId: 'user_1' }) }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  },
}))
// The run writes the bell's text with next-intl's own translator, which the
// global test mock leaves out.
vi.mock('next-intl', async (importOriginal) => importOriginal())
vi.mock('@/i18n/locale-from-request', () => ({ resolveDocumentLocale: async () => 'en' }))
const notify = vi.hoisted(() => vi.fn())
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => 'Europe/Oslo' }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/features/sms/Lib/smsRefusalText.server', () => ({
  smsRefusalForPerson: async (error: unknown) => error,
}))
vi.mock('@/features/scheduled-messages/Lib/availableChannels', () => ({
  getAvailableChannels: async () => ['email'],
}))
vi.mock('@/features/tire-hotel/Lib/tireHotelSettings', () => ({ requireTireHotel: vi.fn() }))

const send = vi.hoisted(() => vi.fn())
vi.mock('@/features/scheduled-messages/Lib/dispatchScheduledMessage', async (importOriginal) => ({
  nextSendAt: (
    await importOriginal<
      typeof import('@/features/scheduled-messages/Lib/dispatchScheduledMessage')
    >()
  ).nextSendAt,
  dispatchScheduledMessage: (message: { id: string }) => send(message.id),
}))
const ticks = vi.hoisted(() => [] as (() => Promise<void>)[])
vi.mock('cron', () => ({
  CronJob: class {
    constructor(_when: string, tick: () => Promise<void>) {
      ticks.push(tick)
    }
    start = vi.fn()
  },
}))

import {
  getScheduledMessages,
  sendScheduledMessageNow,
} from '@/features/scheduled-messages/Actions/scheduledMessageActions'
import { SEND_INTERRUPTED } from '@/features/scheduled-messages/Lib/claimScheduledMessage'
import { messageCustomerAboutTireSet } from '@/features/tire-hotel/Actions/messageCustomerActions'
import { processDueMessages, processScheduledMessages } from '@/lib/cron/scheduled-messages'

const DUE = new Date('2026-05-04T07:00:00Z')
const NOW = new Date('2026-05-04T07:00:10Z')
const NEXT_TICK = new Date('2026-05-04T07:01:10Z')

function queue(id: string, over: Partial<Row> = {}) {
  rows.set(id, {
    id,
    organizationId: 'org_1',
    body: 'Hi',
    status: 'scheduled',
    sendAt: DUE,
    frequency: 'once',
    endDate: null,
    runCount: 0,
    errorMessage: null,
    sentAt: null,
    lastRunAt: null,
    ...over,
  })
}
const row = (id: string) => rows.get(id) as Row

/** A send that hangs until it is told to finish. */
function hold() {
  let finish: (() => void) | undefined
  send.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  return { finish: () => finish?.() }
}
const started = (times: number) => vi.waitFor(() => expect(send).toHaveBeenCalledTimes(times))

beforeEach(() => {
  rows.clear()
  onUpdate.current = undefined
  send.mockReset().mockResolvedValue(undefined)
  notify.mockReset()
})

describe('a batch that outlasts its minute', () => {
  it('sends each message once', async () => {
    queue('a')
    queue('b')
    const slow = hold()
    const first = processDueMessages(NOW)
    await started(1)
    await processDueMessages(NEXT_TICK)
    slow.finish()
    await first
    expect(send.mock.calls.flat().sort()).toEqual(['a', 'b'])
    expect(row('a')).toMatchObject({ status: 'sent', runCount: 1, errorMessage: null, sentAt: NOW })
  })

  it('leaves a repeating message on its next slot, sent once', async () => {
    queue('a', { frequency: 'daily' })
    const slow = hold()
    const first = processDueMessages(NOW)
    await started(1)
    await processDueMessages(NEXT_TICK)
    slow.finish()
    await first
    expect(send).toHaveBeenCalledTimes(1)
    expect(row('a')).toMatchObject({
      status: 'scheduled',
      sendAt: new Date('2026-05-05T07:00:00Z'),
      errorMessage: null,
    })
  })

  it('does not send what was cancelled while it ran', async () => {
    queue('a')
    queue('b')
    const slow = hold()
    const batch = processDueMessages(NOW)
    await started(1)
    row('b').status = 'cancelled'
    slow.finish()
    await batch
    expect(send).toHaveBeenCalledTimes(1)
    expect(row('b').status).toBe('cancelled')
  })

  it('keeps a repeating message cancelled in the middle of its own send', async () => {
    queue('a', { frequency: 'daily' })
    const slow = hold()
    const batch = processDueMessages(NOW)
    await started(1)
    row('a').status = 'cancelled'
    slow.finish()
    await batch
    expect(row('a').status).toBe('cancelled')
  })

  it('is not joined by the next tick', async () => {
    processScheduledMessages()
    const tick = ticks.at(-1) as () => Promise<void>
    // Due in the recent past by the real clock, which the job reads.
    queue('a', { sendAt: new Date(Date.now() - 1000) })
    const slow = hold()
    const first = tick()
    await started(1)
    queue('late', { sendAt: new Date(Date.now() - 1000) })
    await tick()
    expect(send).toHaveBeenCalledTimes(1)
    slow.finish()
    await first
    await tick()
    expect(send.mock.calls.flat()).toEqual(['a', 'late'])
  })
})

it('says so when the server stopped in the middle of a send', async () => {
  queue('a')
  hold()
  void processDueMessages(NOW)
  await started(1)
  // Nothing more happens: the process is gone.
  expect(row('a').status).toBe('failed')
  expect(row('a').errorMessage).toMatch(/server stopped/)
  await processDueMessages(NEXT_TICK)
  expect(send).toHaveBeenCalledTimes(1)
})

it('records why a send failed', async () => {
  queue('a')
  send.mockRejectedValueOnce(new Error('No email address for this message'))
  await processDueMessages(NOW)
  expect(row('a')).toMatchObject({
    status: 'failed',
    errorMessage: 'No email address for this message',
  })
})

describe('Send now', () => {
  it('pressed twice sends once', async () => {
    queue('a', { sendAt: new Date('2027-01-01T10:00:00Z') })
    const slow = hold()
    const first = sendScheduledMessageNow('a')
    await started(1)
    expect(await sendScheduledMessageNow('a')).toMatchObject({
      success: false,
      error: 'alreadySending',
    })
    slow.finish()
    expect(await first).toMatchObject({ success: true })
    expect(send).toHaveBeenCalledTimes(1)
    expect(row('a').status).toBe('sent')
  })

  it('works again for a message a stopped server left behind', async () => {
    queue('a', {
      status: 'failed',
      errorMessage: SEND_INTERRUPTED,
      lastRunAt: new Date(Date.now() - 10 * 60_000),
    })
    expect(await sendScheduledMessageNow('a')).toMatchObject({ success: true })
    expect(row('a')).toMatchObject({ status: 'sent', errorMessage: null })
  })

  it('waits for a slow send to end, however long it takes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      queue('a', { sendAt: new Date('2027-01-01T10:00:00Z') })
      const slow = hold()
      const first = sendScheduledMessageNow('a')
      await started(1)
      await vi.advanceTimersByTimeAsync(12 * 60_000)
      expect(await sendScheduledMessageNow('a')).toMatchObject({ error: 'alreadySending' })
      slow.finish()
      expect(await first).toMatchObject({ success: true })
      expect(send).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('that fails does not take the message from whoever sends it next', async () => {
    queue('a', { sendAt: new Date('2027-01-01T10:00:00Z') })
    send.mockRejectedValueOnce(new Error('No email address for this message'))
    const retry = hold()
    // As soon as the reason is on the message it is free to be tried again.
    let second: Promise<unknown> | undefined
    onUpdate.current = () => {
      if (row('a').errorMessage === 'No email address for this message' && !second) {
        second = sendScheduledMessageNow('a')
      }
    }
    await sendScheduledMessageNow('a')
    await started(2)
    expect(row('a')).toMatchObject({ status: 'failed', errorMessage: SEND_INTERRUPTED })
    await processDueMessages(new Date('2027-01-01T10:00:10Z'))
    expect(send).toHaveBeenCalledTimes(2)
    retry.finish()
    await second
    expect(row('a').status).toBe('sent')
  })

  it('is not repeated by the scheduler', async () => {
    queue('a')
    const slow = hold()
    const pressed = sendScheduledMessageNow('a')
    await started(1)
    await processDueMessages(NOW)
    slow.finish()
    await pressed
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('leaves a message it could not send on its own time', async () => {
    const later = new Date('2027-01-01T10:00:00Z')
    queue('a', { sendAt: later, frequency: 'weekly' })
    send.mockRejectedValueOnce(new Error('No phone number for this message'))
    expect(await sendScheduledMessageNow('a')).toMatchObject({ success: false })
    expect(row('a')).toMatchObject({
      status: 'scheduled',
      sendAt: later,
      runCount: 0,
      errorMessage: 'No phone number for this message',
    })
  })
})

it('a message sent from a tire set is not picked up by the scheduler as well', async () => {
  const slow = hold()
  const pressed = messageCustomerAboutTireSet({
    tireSetId: 'set_1',
    channel: 'email',
    subject: 'Your tires',
    body: 'They are stored.',
  })
  await started(1)
  await processDueMessages(new Date(Date.now() + 1000))
  slow.finish()
  await pressed
  expect(send).toHaveBeenCalledTimes(1)
  expect(row('made').status).toBe('sent')
})

it('is shown as on its way, not as failed, while it is being sent', async () => {
  queue('a', { sendAt: new Date('2027-01-01T10:00:00Z') })
  const slow = hold()
  const pressed = sendScheduledMessageNow('a')
  await started(1)
  expect(await getScheduledMessages()).toMatchObject({
    data: [{ status: 'scheduled', errorMessage: null }],
  })
  slow.finish()
  await pressed
})

describe('a message that was not sent', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  const kari = { customer: { name: 'Kari Nordmann' }, subject: 'Your car is ready', body: 'Hi' }

  it('is said in the bell once, with the way to it, and not again on later runs', async () => {
    queue('a', kari)
    send.mockRejectedValue(new Error('No email address for this message'))

    await processDueMessages(NOW)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org_1',
        title: 'A scheduled message was not sent',
        message: 'Kari Nordmann: Your car is ready. Open Messages to see why and send again.',
        entityUrl: '/messages?tab=scheduled&show=failed',
      })
    )

    await processDueMessages(NEXT_TICK)
    await processDueMessages(new Date(NEXT_TICK.getTime() + 60_000))
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('is one line in the bell when a whole campaign fails, for each workshop', async () => {
    for (const id of ['a', 'b', 'c']) queue(id, kari)
    queue('d', { ...kari, organizationId: 'org_2' })
    send.mockRejectedValue(new Error('Mail server down'))

    await processDueMessages(NOW)

    expect(notify.mock.calls.map(([n]) => [n.organizationId, n.title])).toEqual([
      ['org_1', '3 scheduled messages were not sent'],
      ['org_2', 'A scheduled message was not sent'],
    ])
  })

  it('stays quiet about the ones that failed before', async () => {
    queue('old', { ...kari, status: 'failed', errorMessage: 'No email address' })
    queue('sent', { ...kari, status: 'sent' })
    await processDueMessages(NOW)
    expect(notify).not.toHaveBeenCalled()
  })

  it('is said when it was missed altogether, but not for each slot a repeating one skips', async () => {
    const longAgo = new Date(DUE.getTime() - 5 * 24 * 60 * 60 * 1000)
    queue('daily', { ...kari, sendAt: longAgo, frequency: 'daily' })
    await processDueMessages(NOW)
    await processDueMessages(NEXT_TICK)
    expect(notify).not.toHaveBeenCalled()

    rows.clear()
    queue('once', { ...kari, sendAt: longAgo })
    await processDueMessages(NOW)
    await processDueMessages(NEXT_TICK)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
  })
})
