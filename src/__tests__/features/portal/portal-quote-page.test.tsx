import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerQuoteState } from '@/features/portal/Lib/quoteVisibility'

/**
 * A quote opened in the portal shows its title, its total in the workshop's
 * currency, its dates on the workshop's calendar, and, while it waits on the
 * customer, the buttons to answer it with.
 */

const quote = {
  id: 'q1',
  title: 'Brake overhaul',
  quoteNumber: 'Q-1001',
  status: 'sent',
  totalAmount: 4200,
  // 23:30 UTC on 30 Nov is already 1 December in Auckland.
  createdAt: '2026-11-30T23:30:00.000Z',
  validUntil: null as string | null,
  vehicle: { make: 'Volvo', model: 'V70', year: 2015 },
  state: 'waiting' as CustomerQuoteState,
  stillValid: true,
  version: 'v1',
  spec: {},
}

const refresh = vi.hoisted(() => vi.fn())
vi.mock('next-intl/server', async () => {
  const { useTranslations } = await import('next-intl')
  return { getTranslations: async (namespace: string) => useTranslations(namespace) }
})
vi.mock('@/features/portal/Actions/getPortalQuote', () => ({
  getPortalQuote: vi.fn(async () => ({ success: true, data: quote })),
}))
vi.mock('@/features/portal/Actions/respondToPortalQuote', () => ({
  respondToPortalQuote: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  useRouter: () => ({ refresh, push: vi.fn() }),
}))
vi.mock('@/features/portal/Components/PortalShell', () => ({
  PortalShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
vi.mock('@/features/invoice-designer/Render/SpecSheet', () => ({
  SpecSheet: () => <div data-testid="sheet" />,
}))
vi.mock('@/lib/portal-slug', () => ({ resolvePortalOrg: async () => ({ id: 'org1' }) }))
vi.mock('@/features/portal/Lib/portalFormat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/portal/Lib/portalFormat')>()
  return {
    ...actual,
    portalFormat: async () =>
      actual.buildPortalFormat({
        locale: 'en-NZ',
        timeZone: 'Pacific/Auckland',
        timeFormat: '24h',
        dateFormat: 'dd/MM/yyyy',
        money: (amount) => `NZ$${amount.toFixed(2)}`,
        today: 'Today',
        tomorrow: 'Tomorrow',
        now: new Date('2026-11-15T00:00:00Z'),
      }),
  }
})

import PortalQuotePage from '@/app/(public)/portal/[orgId]/quotes/[quoteId]/page'
import { respondToPortalQuote } from '@/features/portal/Actions/respondToPortalQuote'

async function renderPage() {
  return render(
    await PortalQuotePage({ params: Promise.resolve({ orgId: 'fjord', quoteId: 'q1' }) })
  )
}

describe('a quote in the customer portal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(respondToPortalQuote).mockImplementation(async (input) => ({
      success: true,
      data: { status: (input as { answer: 'accepted' | 'changes_requested' | 'rejected' }).answer },
    }))
  })

  it('shows the title, the total and the day on the workshop calendar', async () => {
    await renderPage()
    expect(screen.getByRole('heading', { name: 'Brake overhaul' })).toBeInTheDocument()
    expect(screen.getByText('NZ$4200.00')).toBeInTheDocument()
    // Not "Sent", which is what the workshop did.
    expect(screen.getByText('Waiting for your answer')).toBeInTheDocument()
    expect(screen.getByText('01/12/2026')).toBeInTheDocument()
    expect(screen.getByTestId('sheet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Back to quotes/ })).toHaveAttribute(
      'href',
      '/portal/fjord/quotes'
    )
  })

  it('takes its colours from the portal theme, so it reads on the dark one', async () => {
    const { container } = await renderPage()
    expect(container.innerHTML).not.toMatch(
      /\b(?:text|bg|border)-(?:muted-foreground|foreground|primary|destructive|card|muted|background|border)\b/
    )
  })

  it('puts the sheet in a region that scrolls sideways on a phone instead of shrinking it', async () => {
    await renderPage()
    const region = screen.getByRole('region', { name: 'The full quote' })
    expect(region).toHaveClass('overflow-x-auto')
    expect(region).toContainElement(screen.getByTestId('sheet'))
  })

  it('lets the customer accept or ask for changes while the quote waits for an answer', async () => {
    await renderPage()
    expect(screen.getByText('The workshop is waiting for your answer')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Accept quote' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ask for changes' })).toBeInTheDocument()
    // No dead end, and no trip out of the portal to answer.
    expect(screen.queryByText(/contact the workshop/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Answer this quote/ })).not.toBeInTheDocument()
  })

  it('accepts after one confirmation and then says so', async () => {
    const user = userEvent.setup()
    await renderPage()

    await user.click(screen.getByRole('button', { name: 'Accept quote' }))
    expect(respondToPortalQuote).not.toHaveBeenCalled()
    expect(screen.getByText('Accept this quote?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Yes, accept' }))

    expect(respondToPortalQuote).toHaveBeenCalledWith({
      quoteId: 'q1',
      answer: 'accepted',
      version: 'v1',
      message: undefined,
    })
    expect(await screen.findByText('You accepted this quote')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Accept quote' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ask for changes' })).not.toBeInTheDocument()
  })

  it('sends what the customer wants changed, and not before they have said it', async () => {
    const user = userEvent.setup()
    await renderPage()

    await user.click(screen.getByRole('button', { name: 'Ask for changes' }))
    const send = screen.getByRole('button', { name: 'Send to the workshop' })
    expect(send).toBeDisabled()
    await user.type(screen.getByLabelText('What would you like changed?'), 'Skip the wipers')
    await user.click(send)

    expect(respondToPortalQuote).toHaveBeenCalledWith({
      quoteId: 'q1',
      answer: 'changes_requested',
      version: 'v1',
      message: 'Skip the wipers',
    })
    expect(await screen.findByText('You asked for changes')).toBeInTheDocument()
  })

  it('turns the quote down after asking once, without needing a reason', async () => {
    const user = userEvent.setup()
    await renderPage()

    await user.click(screen.getByRole('button', { name: 'No thanks' }))
    expect(respondToPortalQuote).not.toHaveBeenCalled()
    expect(screen.getByText('Turn down this quote?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Yes, turn it down' }))

    expect(respondToPortalQuote).toHaveBeenCalledWith({
      quoteId: 'q1',
      answer: 'rejected',
      version: 'v1',
      message: '',
    })
    expect(await screen.findByText('You turned down this quote')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Accept quote' })).not.toBeInTheDocument()
  })

  it('keeps the reason when the no could not be sent', async () => {
    vi.mocked(respondToPortalQuote).mockResolvedValue({ success: false, error: 'nope' })
    const user = userEvent.setup()
    await renderPage()
    await user.click(screen.getByRole('button', { name: 'No thanks' }))
    await user.type(screen.getByLabelText(/^Reason/), 'I sold the car')
    await user.click(screen.getByRole('button', { name: 'Yes, turn it down' }))
    expect(screen.getByRole('alert')).toHaveTextContent('We could not send your answer. Try again.')
    expect(screen.getByLabelText(/^Reason/)).toHaveValue('I sold the car')
  })

  it('keeps the buttons and says so when the answer could not be sent', async () => {
    vi.mocked(respondToPortalQuote).mockResolvedValue({ success: false, error: 'nope' })
    const user = userEvent.setup()
    await renderPage()

    await user.click(screen.getByRole('button', { name: 'Accept quote' }))
    await user.click(screen.getByRole('button', { name: 'Yes, accept' }))

    // Said on the page, where the buttons are, in the portal's own colours.
    expect(screen.getByRole('alert')).toHaveTextContent('We could not send your answer. Try again.')
    expect(screen.queryByText('You accepted this quote')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Accept quote' })).toBeInTheDocument()
  })

  it('says so and shows the quote again when the workshop changed it meanwhile', async () => {
    vi.mocked(respondToPortalQuote).mockResolvedValue({ success: true, data: { changed: true } })
    const user = userEvent.setup()
    await renderPage()
    await user.click(screen.getByRole('button', { name: 'Accept quote' }))
    await user.click(screen.getByRole('button', { name: 'Yes, accept' }))

    expect(screen.getByRole('alert')).toHaveTextContent(/has changed this quote/)
    expect(screen.queryByText('You accepted this quote')).not.toBeInTheDocument()
    expect(refresh).toHaveBeenCalled()
  })

  describe('that takes no answer', () => {
    const settled = { ...quote }
    afterEach(() => {
      Object.assign(quote, settled)
    })

    it.each([
      ['expired', 'Expired', /was valid until 01\/12\/2026/],
      ['rejected', 'Rejected', /This quote was turned down/],
      ['converted', 'Now a job', /This quote is now a job at the workshop/],
      ['accepted', 'Accepted', /You accepted this quote/],
    ] as const)('says why when it is %s', async (state, badge, reason) => {
      Object.assign(quote, {
        state,
        stillValid: state !== 'expired',
        validUntil: '2026-11-30T23:30:00.000Z',
      })
      await renderPage()
      expect(screen.getByText(badge)).toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent(reason)
      expect(screen.queryByText('The workshop is waiting for your answer')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Accept quote' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Ask for changes' })).not.toBeInTheDocument()
    })

    it('can still be turned down by a customer who asked for changes', async () => {
      quote.state = 'changes_requested'
      await renderPage()
      await userEvent.click(screen.getByRole('button', { name: 'No thanks' }))
      await userEvent.click(screen.getByRole('button', { name: 'Yes, turn it down' }))
      expect(await screen.findByText('You turned down this quote')).toBeInTheDocument()
    })

    it('can still be accepted by a customer who asked for changes, while it is valid', async () => {
      quote.state = 'changes_requested'
      const { unmount } = await renderPage()
      await userEvent.click(screen.getByRole('button', { name: 'Accept quote' }))
      await userEvent.click(screen.getByRole('button', { name: 'Yes, accept' }))
      expect(await screen.findByText('You accepted this quote')).toBeInTheDocument()
      unmount()

      quote.stillValid = false
      await renderPage()
      expect(screen.getByText('You asked for changes')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Accept quote' })).not.toBeInTheDocument()
    })
  })
})
