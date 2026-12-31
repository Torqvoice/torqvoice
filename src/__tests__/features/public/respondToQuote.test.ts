import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The link is open: whether an expired one is refused is share-link-open's
// business, and each of these tests is about what happens after that.
const findSharedDocument = vi.hoisted(() => vi.fn(async () => ({ open: true })))
vi.mock('@/lib/share-link.server', () => ({ findSharedDocument }))
const zone = vi.hoisted(() => ({ name: 'UTC' }))
vi.mock('@/lib/workshop-timezone', () => ({ workshopTimeZone: async () => zone.name }))

vi.mock('@/lib/db', () => ({
  db: {
    quote: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}))

vi.mock('@/lib/notify', () => ({
  notify: vi.fn(),
}))

import { respondToQuote } from '@/features/quotes/Actions/quoteResponseActions'
import { quoteVersion } from '@/features/quotes/Lib/quoteVersion.server'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'

const mockFindFirst = vi.mocked(db.quote.findFirst)
const mockUpdate = vi.mocked(db.quote.updateMany)
const mockNotify = vi.mocked(notify)

const SENT_QUOTE = {
  id: 'quote-1',
  quoteNumber: 'QT-0001',
  title: 'Oil Change',
  description: null,
  subtotal: 100,
  discountAmount: 0,
  taxRate: 0,
  taxAmount: 0,
  totalAmount: 100,
  partItems: [{ name: 'Oil filter', quantity: 1, unitPrice: 100, total: 100, excluded: false }],
  laborItems: [],
  status: 'sent',
  organizationId: 'org-1',
  customer: { name: 'John Doe' },
}

beforeEach(() => {
  vi.resetAllMocks()
  mockUpdate.mockResolvedValue({ count: 1 })
  findSharedDocument.mockResolvedValue({ open: true })
})

describe('respondToQuote', () => {
  it('throws ZodError when required fields are missing', async () => {
    await expect(respondToQuote({})).rejects.toThrow()
  })

  it('throws ZodError when action is not a valid enum value', async () => {
    await expect(
      respondToQuote({ quoteId: 'q-1', publicToken: 'tok-1', action: 'converted' })
    ).rejects.toThrow()
  })

  it('returns error when quote is not found', async () => {
    mockFindFirst.mockResolvedValue(null)
    const result = await respondToQuote({
      quoteId: 'bad-id',
      publicToken: 'bad-token',
      action: 'accepted',
    })
    expect(result).toEqual({ success: false, error: 'Quote not found' })
  })

  it('refuses an answer through a link that has expired, and changes nothing', async () => {
    mockFindFirst.mockResolvedValue(SENT_QUOTE as any)
    findSharedDocument.mockResolvedValue({ open: false })
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'accepted',
    })
    expect(result).toEqual({ success: false, error: 'This link has expired' })
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('returns error when quote status is already accepted', async () => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, status: 'accepted' } as any)
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'accepted',
    })
    expect(result).toEqual({ success: false, error: 'This quote can no longer be updated' })
  })

  it('returns error when quote status is rejected', async () => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, status: 'rejected' } as any)
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'accepted',
    })
    expect(result).toEqual({ success: false, error: 'This quote can no longer be updated' })
  })

  it('returns error when quote status is expired', async () => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, status: 'expired' } as any)
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'accepted',
    })
    expect(result).toEqual({ success: false, error: 'This quote can no longer be updated' })
  })

  it('returns error when quote status is converted', async () => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, status: 'converted' } as any)
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'accepted',
    })
    expect(result).toEqual({ success: false, error: 'This quote can no longer be updated' })
  })

  it('accepts a sent quote and updates status', async () => {
    mockFindFirst.mockResolvedValue(SENT_QUOTE as any)
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'accepted',
    })
    expect(result).toEqual({ success: true })
    expect(mockUpdate).toHaveBeenCalledWith({
      // One statement: the answer is written only while the quote can still take one.
      where: {
        id: 'quote-1',
        organizationId: 'org-1',
        status: { in: ['draft', 'sent', 'changes_requested'] },
      },
      data: { status: 'accepted', customerMessage: null, responseDismissedAt: null },
    })
  })

  it.each([
    ['with the reason they gave', '  Too much for this car ', 'Too much for this car'],
    // Empty, not missing: that is what says the customer gave this no.
    ['without a reason', undefined, ''],
  ])('turns a quote down %s', async (_, message, kept) => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, status: 'changes_requested' } as any)
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'rejected',
      message,
    })
    expect(result).toEqual({ success: true })
    expect(mockUpdate).toHaveBeenCalledWith({
      where: {
        id: 'quote-1',
        organizationId: 'org-1',
        status: { in: ['draft', 'sent', 'changes_requested'] },
      },
      data: { status: 'rejected', customerMessage: kept, responseDismissedAt: null },
    })
  })

  it.each([
    'accepted',
    'rejected',
    'converted',
    'expired',
  ])('takes no no to a quote that is %s', async (status) => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, status } as any)
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'rejected',
    })
    expect(result.success).toBe(false)
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('leaves a quote alone that the workshop converted while the customer was answering', async () => {
    // The page read "sent"; by the time the answer is written it is converted.
    mockFindFirst.mockResolvedValue(SENT_QUOTE as any)
    mockUpdate.mockResolvedValue({ count: 0 })
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'accepted',
    })
    expect(result).toEqual({ success: false, error: 'This quote can no longer be updated' })
    // The workshop is not told of an answer that did not happen.
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('counts one of two answers sent at the same moment', async () => {
    mockFindFirst.mockResolvedValue(SENT_QUOTE as any)
    mockUpdate.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    const answer = { quoteId: 'quote-1', publicToken: 'tok-1', action: 'accepted' }
    const results = await Promise.all([respondToQuote(answer), respondToQuote(answer)])
    expect(results.map((result) => result.success).sort()).toEqual([false, true])
    expect(mockNotify).toHaveBeenCalledTimes(1)
  })

  it('accepts a draft quote', async () => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, status: 'draft' } as any)
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'accepted',
    })
    expect(result).toEqual({ success: true })
  })

  it('submits changes_requested and stores customer message', async () => {
    mockFindFirst.mockResolvedValue(SENT_QUOTE as any)
    const result = await respondToQuote({
      quoteId: 'quote-1',
      publicToken: 'tok-1',
      action: 'changes_requested',
      message: 'Please add an extra oil filter',
    })
    expect(result).toEqual({ success: true })
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 'quote-1', organizationId: 'org-1', status: { in: ['draft', 'sent'] } },
      data: {
        status: 'changes_requested',
        customerMessage: 'Please add an extra oil filter',
        responseDismissedAt: null,
      },
    })
  })

  it('stores null customerMessage when no message is provided', async () => {
    mockFindFirst.mockResolvedValue(SENT_QUOTE as any)
    await respondToQuote({ quoteId: 'quote-1', publicToken: 'tok-1', action: 'accepted' })
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ customerMessage: null }) })
    )
  })

  it('sends a notification after accepting', async () => {
    mockFindFirst.mockResolvedValue(SENT_QUOTE as any)
    await respondToQuote({ quoteId: 'quote-1', publicToken: 'tok-1', action: 'accepted' })
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        type: 'quote_response',
        title: 'Quote Accepted',
        entityId: 'quote-1',
      })
    )
  })

  it('sends a notification after changes_requested', async () => {
    mockFindFirst.mockResolvedValue(SENT_QUOTE as any)
    await respondToQuote({ quoteId: 'quote-1', publicToken: 'tok-1', action: 'changes_requested' })
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'quote_response', title: 'Quote Changes Requested' })
    )
  })

  it('does not send a notification when quote has no organizationId', async () => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, organizationId: null } as any)
    await respondToQuote({ quoteId: 'quote-1', publicToken: 'tok-1', action: 'accepted' })
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('uses customer name in notification message', async () => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, customer: { name: 'Alice' } } as any)
    await respondToQuote({ quoteId: 'quote-1', publicToken: 'tok-1', action: 'accepted' })
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Alice') })
    )
  })

  it("falls back to 'A customer' in notification when customer name is missing", async () => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, customer: null } as any)
    await respondToQuote({ quoteId: 'quote-1', publicToken: 'tok-1', action: 'accepted' })
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('A customer') })
    )
  })
})

describe('a page the customer opened earlier', () => {
  const answer = (action: 'accepted' | 'changes_requested', more: object = {}) =>
    respondToQuote({ quoteId: 'quote-1', publicToken: 'tok-1', action, ...more })

  it('takes the answer when the quote still reads as it did', async () => {
    mockFindFirst.mockResolvedValue(SENT_QUOTE as any)
    expect(await answer('accepted', { version: quoteVersion(SENT_QUOTE) })).toEqual({
      success: true,
    })
  })

  it.each([
    ['the total', { totalAmount: 120 }],
    [
      'a line',
      {
        partItems: [
          { name: 'Oil filter (OEM)', quantity: 1, unitPrice: 100, total: 100, excluded: false },
        ],
      },
    ],
  ])('takes no answer once the workshop has changed %s', async (_what, change) => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, ...change } as any)
    expect(await answer('accepted', { version: quoteVersion(SENT_QUOTE) })).toMatchObject({
      success: false,
      changed: true,
    })
    expect(mockUpdate).not.toHaveBeenCalled()
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('lets a customer who asked for changes accept, but not ask twice', async () => {
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, status: 'changes_requested' } as any)
    expect((await answer('accepted')).success).toBe(true)
    expect((await answer('changes_requested', { message: 'And this' })).success).toBe(false)
  })
})

describe('a quote past its last valid day', () => {
  // Valid until the 10th.
  const validUntil = new Date('2026-12-10T12:00:00Z')
  const answer = (action: 'accepted' | 'changes_requested') =>
    respondToQuote({ quoteId: 'quote-1', publicToken: 'tok-1', action, message: 'Cheaper pads' })

  afterEach(() => {
    vi.useRealTimers()
    zone.name = 'UTC'
  })

  it.each(['draft', 'sent'])('takes no answer while it is %s', async (status) => {
    vi.useFakeTimers({ now: new Date('2026-12-11T00:30:00Z') })
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, status, validUntil } as any)
    for (const action of ['accepted', 'changes_requested'] as const) {
      expect(await answer(action)).toEqual({
        success: false,
        error: 'This quote can no longer be updated',
      })
    }
    expect(mockUpdate).not.toHaveBeenCalled()
    expect(mockNotify).not.toHaveBeenCalled()
  })

  it('can be accepted all of that day at the workshop', async () => {
    // The 11th in UTC, still the 10th in Los Angeles.
    vi.useFakeTimers({ now: new Date('2026-12-11T07:30:00Z') })
    zone.name = 'America/Los_Angeles'
    mockFindFirst.mockResolvedValue({ ...SENT_QUOTE, validUntil } as any)
    expect(await answer('accepted')).toEqual({ success: true })
  })
})
