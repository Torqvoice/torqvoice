// @vitest-environment node
/**
 * A conversation longer than one page opens on its newest messages, and
 * "Load older" goes back through the rest once each.
 *
 * WhatsApp read the first hundred messages ever sent, so from the hundred and
 * first on nothing new showed. Texts and Telegram opened right, but handed out
 * the newest message as the place to load older ones from, so the button
 * repeated the page it was pressed on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; body: string; createdAt: Date }
type Query = {
  orderBy: Record<string, 'asc' | 'desc'> | Record<string, 'asc' | 'desc'>[]
  take: number
  skip?: number
  cursor?: { id: string }
}

const store = vi.hoisted(() => ({ rows: [] as unknown[] }))

/** What the database does with an order, a cursor and a page size. */
function findMany(query: Query): Promise<Row[]> {
  const order = [query.orderBy].flat()
  const direction = order[0].createdAt === 'desc' ? -1 : 1
  const rows = [...(store.rows as Row[])].sort(
    (a, b) => direction * (a.createdAt.getTime() - b.createdAt.getTime())
  )
  const from = query.cursor ? rows.findIndex((row) => row.id === query.cursor?.id) : 0
  const start = from + (query.skip ?? 0)
  return Promise.resolve(rows.slice(start, start + query.take))
}

vi.mock('@/lib/db', () => ({
  db: {
    customer: { findFirst: async () => ({ name: 'Kari', phone: '+4712345678' }) },
    smsMessage: { findMany: (query: Query) => findMany(query) },
    telegramMessage: { findMany: (query: Query) => findMany(query) },
    whatsappMessage: { findMany: (query: Query) => findMany(query) },
  },
}))
vi.mock('@/lib/with-auth', () => ({
  withAuth: async (fn: (ctx: { organizationId: string }) => Promise<unknown>) => ({
    success: true,
    data: await fn({ organizationId: 'org_1' }),
  }),
}))
vi.mock('@/lib/sms', () => ({
  getPlatformSmsAllowance: async () => null,
  normalizeOrgPhone: vi.fn(),
}))
vi.mock('@/lib/telegram', () => ({ sendTelegramMessage: vi.fn() }))
vi.mock('@/lib/whatsapp', () => ({}))
vi.mock('@/lib/files/manager', () => ({ releaseFiles: vi.fn() }))
vi.mock('@/features/sms/Lib/deliverSms.server', () => ({ deliverSms: vi.fn() }))

import { getConversation } from '@/features/sms/Actions/smsActions'
import { getTelegramConversation } from '@/features/telegram/Actions/telegramActions'
import {
  getWhatsappConversation,
  getWhatsappConversationByPhone,
} from '@/features/whatsapp/Actions/whatsappActions'

/** Message 1 is the oldest. */
function conversationOf(count: number) {
  store.rows = Array.from({ length: count }, (_, i) => ({
    id: `m${i + 1}`,
    body: `Message ${i + 1}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
  }))
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `Message ${from + i}`)
const bodies = (messages: { body: string | null }[] | undefined) => messages?.map((m) => m.body)

beforeEach(() => {
  store.rows = []
})

describe('a long WhatsApp conversation', () => {
  it.each([
    ['of a customer', () => getWhatsappConversation('cust_1')],
    ['of a bare number', () => getWhatsappConversationByPhone('+4712345678')],
  ])('%s shows the newest messages, oldest of them first', async (_, read) => {
    conversationOf(130)
    const result = await read()
    expect(bodies(result.data)).toEqual(range(31, 130))
  })
})

describe.each([
  ['texts', getConversation],
  ['Telegram', getTelegramConversation],
])('a long conversation in %s', (_, read) => {
  it('goes back through every message once', async () => {
    conversationOf(120)

    const first = await read('cust_1')
    expect(bodies(first.data?.messages)).toEqual(range(71, 120))

    const second = await read('cust_1', first.data?.nextCursor ?? undefined)
    expect(bodies(second.data?.messages)).toEqual(range(21, 70))

    const last = await read('cust_1', second.data?.nextCursor ?? undefined)
    expect(bodies(last.data?.messages)).toEqual(range(1, 20))
    expect(last.data?.nextCursor).toBeNull()
  })
})
