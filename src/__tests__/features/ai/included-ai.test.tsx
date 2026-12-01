/**
 * What a workshop sees of the AI included in its plan: a line saying what is
 * sent where, at every place that uses it, and at the daily limit a message
 * instead of a failure. A workshop with its own provider sees neither.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getIncludedAiLimit = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/ai/Actions/aiChatActions', () => ({
  listAskAiChats: async () => ({ success: true, data: [] }),
  loadAskAiChat: vi.fn(),
  deleteAskAiChat: vi.fn(),
  getIncludedAiLimit: () => getIncludedAiLimit(),
}))

import { ServiceTypeProvider } from '@/components/service-type-context'
import { handleGated, UpgradeGateDialog, useUpgradeGate } from '@/components/upgrade-gate'
import { AskAiSheet } from '@/features/ai/Components/AskAiSheet'
import {
  IncludedAiNotice,
  IncludedAiProvider,
  type IncludedAiUse,
} from '@/features/ai/Components/IncludedAi'

const inWorkshop = (children: ReactNode, { included = true, type = 'automotive' } = {}) => (
  <ServiceTypeProvider serviceType={type}>
    <IncludedAiProvider included={included}>{children}</IncludedAiProvider>
  </ServiceTypeProvider>
)

const sheet = <AskAiSheet subject={{ type: 'vehicle', id: 'v1' }} title="2018 Volkswagen Golf" />
const DISCLAIMER = /Answers are generated from the records/
const NOTICE =
  "Included AI, run by Anthropic. Your question and this vehicle's details are sent there. Check the answers."

async function openSheet(options?: Parameters<typeof inWorkshop>[1]) {
  render(inWorkshop(sheet, options))
  fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
  await screen.findByPlaceholderText('Ask a question...')
}

beforeEach(() => {
  getIncludedAiLimit.mockReset().mockResolvedValue({ success: true, data: null })
  useUpgradeGate.setState({ isOpen: false, gate: null })
})

describe('the notice', () => {
  it.each<[IncludedAiUse, RegExp]>([
    ['askCustomer', /this customer's details/],
    ['serviceDescription', /vehicle, parts and labor/],
    ['historySummary', /service history/],
    ['commonIssues', /make, model and year/],
    ['document', /The photo is sent/],
    ['partPhoto', /photos of this part/],
    ['importMapping', /column names and a few values/],
  ])('says for %s what is sent', (use, words) => {
    render(inWorkshop(<IncludedAiNotice use={use} />))
    expect(screen.getByText(words)).toHaveTextContent('Anthropic')
  })

  it('calls a boat a vessel', () => {
    render(inWorkshop(<IncludedAiNotice use="serviceDescription" />, { type: 'marine' }))
    expect(screen.getByText(/The vessel, parts and labor/)).toBeInTheDocument()
  })

  it('is not shown to a workshop with its own provider', () => {
    const { container } = render(
      inWorkshop(<IncludedAiNotice use="document" />, { included: false })
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Ask AI', () => {
  it('says who answers and what is sent, under the box', async () => {
    await openSheet()
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    expect(screen.queryByText(DISCLAIMER)).not.toBeInTheDocument()
  })

  it('is as before for a workshop with its own provider', async () => {
    await openSheet({ included: false })
    expect(screen.getByText(DISCLAIMER)).toBeInTheDocument()
    expect(screen.queryByText(/Anthropic/)).not.toBeInTheDocument()
    expect(getIncludedAiLimit).not.toHaveBeenCalled()
  })

  it('says today is used up when it is, and takes no question', async () => {
    getIncludedAiLimit.mockResolvedValue({ success: true, data: 'platformAiDaily' })
    await openSheet()
    expect(await screen.findByText("Today's AI is used up")).toBeInTheDocument()
    expect(
      screen.getByText(
        'It starts again at midnight. Connect your own AI provider to keep going now.'
      )
    ).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Ask a question...')).toBeDisabled()
    // The button that opened it is still there, and the notice still stands.
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
  })

  it('does not promise midnight when everybody is paused', async () => {
    getIncludedAiLimit.mockResolvedValue({ success: true, data: 'platformAiPaused' })
    await openSheet()
    expect(await screen.findByText('AI is paused for now')).toBeInTheDocument()
    expect(screen.queryByText(/midnight/)).not.toBeInTheDocument()
  })

  it('hands back the question that reached the limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error: 'no', gated: { feature: 'platformAiDaily' } }, { status: 403 })
      )
    )
    await openSheet()
    const box = screen.getByPlaceholderText('Ask a question...')
    fireEvent.change(box, { target: { value: 'When were the brakes done?' } })
    await act(async () => {
      fireEvent.keyDown(box, { key: 'Enter' })
    })
    expect(await screen.findByText("Today's AI is used up")).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Ask a question...')).toHaveValue(
      'When were the brakes done?'
    )
    vi.unstubAllGlobals()
  })

  it('asks again each time it is opened, since a day goes by', async () => {
    getIncludedAiLimit.mockResolvedValueOnce({ success: true, data: 'platformAiDaily' })
    await openSheet()
    await screen.findByText("Today's AI is used up")
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
    await waitFor(() => expect(screen.getByPlaceholderText('Ask a question...')).not.toBeDisabled())
    expect(screen.queryByText("Today's AI is used up")).not.toBeInTheDocument()
  })

  it('still takes a question when the limit cannot be read', async () => {
    getIncludedAiLimit.mockRejectedValue(new Error('offline'))
    await openSheet()
    expect(screen.getByPlaceholderText('Ask a question...')).not.toBeDisabled()
  })
})

describe('every other AI button', () => {
  it('says today is used up, and offers a provider rather than a plan', async () => {
    render(<UpgradeGateDialog />)
    act(() => {
      handleGated({ gated: { feature: 'platformAiDaily' } })
    })
    expect(await screen.findByText("Today's AI is used up")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Connect a provider' })).toHaveAttribute(
      'href',
      '/settings/integrations?category=ai'
    )
  })
})
