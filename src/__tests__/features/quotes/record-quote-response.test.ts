// @vitest-environment node
/**
 * A customer's answer to a quote reaches the workshop's bell, and the
 * notification opens that quote: not the dashboard, not the list.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({ db: { quote: { updateMany: vi.fn() } } }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
// The real one: the event's sentence is rendered from the messages.
vi.unmock('next-intl')

import { recordQuoteResponse } from '@/features/quotes/Lib/recordQuoteResponse'
import { dispatchWebhookEvent } from '@/features/webhooks/Lib/dispatcher'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'

const quote = {
  id: 'q1',
  organizationId: 'org1',
  quoteNumber: 'Q-2026-010',
  title: 'Suspension refresh',
  customer: { name: 'Sarah Coleman' },
}

describe("a customer's answer in the workshop's bell", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(db.quote.updateMany).mockResolvedValue({ count: 1 })
  })

  it('opens the quote when the customer asked for changes', async () => {
    await recordQuoteResponse(quote, 'changes_requested', 'Without the rear arms?', {
      from: ['sent'],
    })
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Quote Changes Requested',
        entityType: 'quote',
        entityId: 'q1',
        entityUrl: '/quotes/q1',
      })
    )
  })

  it('opens the quote when the customer accepted it', async () => {
    await recordQuoteResponse(quote, 'accepted', null, { from: ['sent'] })
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Quote Accepted', entityUrl: '/quotes/q1' })
    )
  })

  it('says that the customer turned the quote down, and opens it', async () => {
    await recordQuoteResponse(quote, 'rejected', null, { from: ['sent'] })
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Quote Rejected',
        message: 'Sarah Coleman said no to quote Q-2026-010',
        entityUrl: '/quotes/q1',
      })
    )
  })

  it('tells nobody about an answer that did not happen', async () => {
    vi.mocked(db.quote.updateMany).mockResolvedValue({ count: 0 })
    expect(await recordQuoteResponse(quote, 'accepted', null, { from: ['sent'] })).toBe(false)
    expect(notify).not.toHaveBeenCalled()
  })
})

describe("a customer's answer in the workshop's own webhooks", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(db.quote.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(dispatchWebhookEvent).mockResolvedValue(undefined)
  })

  it.each([
    'accepted',
    'changes_requested',
    'rejected',
  ] as const)('is the quote.status event a status set in the app gives: %s', async (answer) => {
    await recordQuoteResponse(quote, answer, null, { from: ['sent'] })
    expect(dispatchWebhookEvent).toHaveBeenCalledTimes(1)
    expect(dispatchWebhookEvent).toHaveBeenCalledWith({
      event: 'quote.status',
      organizationId: 'org1',
      entity: 'Quote',
      entityId: 'q1',
      message: `Changed quote status to ${answer}`,
      // The customer answered, nobody in the workshop.
      userId: null,
      data: {
        quoteId: 'q1',
        status: answer,
        details: { key: 'quote_status', params: { status: answer } },
      },
    })
  })

  it('is not sent for an answer that did not happen', async () => {
    vi.mocked(db.quote.updateMany).mockResolvedValue({ count: 0 })
    await recordQuoteResponse(quote, 'accepted', null, { from: ['sent'] })
    expect(dispatchWebhookEvent).not.toHaveBeenCalled()
  })

  it('failing does not lose the answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(dispatchWebhookEvent).mockRejectedValue(new Error('webhooks down'))
    await expect(recordQuoteResponse(quote, 'accepted', null, { from: ['sent'] })).resolves.toBe(
      true
    )
  })
})
