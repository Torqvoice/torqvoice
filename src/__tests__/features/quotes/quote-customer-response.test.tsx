/**
 * What the customer wrote about a quote, on the quote.
 *
 * "Mark as Resolved" used to delete it, just as the workshop sat down to make
 * the changes it asked for. The quote goes back to draft and the words stay.
 */

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useTranslations } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const updateQuoteStatus = vi.fn()
vi.mock('@/features/quotes/Actions/quoteActions', () => ({
  updateQuoteStatus: (...args: unknown[]) => updateQuoteStatus(...args),
}))

import { QuoteCustomerResponse } from '@/features/quotes/Components/QuoteCustomerResponse'

const onResolve = vi.fn()
function Response({ status }: { status: string }) {
  const t = useTranslations('quotes')
  return (
    <QuoteCustomerResponse
      quoteId="q1"
      status={status}
      message="Cheaper pads, please"
      respondedAt={new Date('2026-12-01T10:00:00Z')}
      resolving={false}
      onResolve={onResolve}
      t={t}
    />
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  updateQuoteStatus.mockResolvedValue({ success: true, data: {} })
})

describe("the customer's answer on a quote", () => {
  it('puts a quote with a change request back to draft, and says what comes next', async () => {
    render(<Response status="changes_requested" />)
    await userEvent.click(screen.getByRole('button', { name: 'Mark as Resolved' }))

    expect(updateQuoteStatus).toHaveBeenCalledWith('q1', 'draft')
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'The quote is a draft again. Send it when your changes are done.'
      )
    )
    expect(refresh).toHaveBeenCalled()
    expect(onResolve).not.toHaveBeenCalled()
  })

  it('says why when it could not be put back', async () => {
    updateQuoteStatus.mockResolvedValue({ success: false, error: 'Quote not found' })
    render(<Response status="changes_requested" />)
    await userEvent.click(screen.getByRole('button', { name: 'Mark as Resolved' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Quote not found'))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each(['draft', 'sent'])('keeps the message in sight while the quote is %s', (status) => {
    render(<Response status={status} />)
    expect(screen.getByText(/Cheaper pads, please/)).toBeInTheDocument()
    // Nothing waits for an answer here any more.
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('leaves an acceptance to the page', async () => {
    render(<Response status="accepted" />)
    await userEvent.click(screen.getByRole('button', { name: 'Mark as Resolved' }))
    expect(onResolve).toHaveBeenCalled()
    expect(updateQuoteStatus).not.toHaveBeenCalled()
  })
})
