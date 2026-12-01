/**
 * What a workshop sees of the AI included in its plan: a line saying what is
 * sent where, at every place that uses it, and at the daily limit a message
 * instead of a failure. A workshop with its own provider sees neither.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getIncludedAiLimit = vi.fn()

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/features/ai/Actions/aiChatActions', () => ({
  listAskAiChats: async () => ({
    success: true,
    data: [
      { id: 'long', title: 'A long chat', updatedAt: new Date('2026-12-01T09:00:00Z') },
      { id: 'short', title: 'A short chat', updatedAt: new Date('2026-12-01T08:00:00Z') },
    ],
  }),
  loadAskAiChat: async (id: string) => ({
    success: true,
    data: [
      { role: 'user', content: `asked in ${id}` },
      { role: 'assistant', content: `answered in ${id}` },
    ],
  }),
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

  describe('refused a question', () => {
    const QUESTION = 'When were the brakes done?'
    const CHAT_TOO_BIG =
      "This chat needs more than is left of today's AI. Start a new chat, or connect your own AI provider."
    const QUESTION_TOO_BIG =
      "This question needs more than is left of today's AI. Ask a shorter question, or connect your own AI provider."
    const box = () => screen.getByPlaceholderText('Ask a question...')
    const says = (data: string | null) => ({ success: true, data })

    beforeEach(() => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({ error: 'no', gated: { feature: refusedAs } }, { status: 403 })
        )
      )
      refusedAs = 'platformAiDaily'
    })
    afterEach(() => vi.unstubAllGlobals())
    let refusedAs = 'platformAiDaily'

    async function askIt() {
      fireEvent.change(box(), { target: { value: QUESTION } })
      await act(async () => {
        fireEvent.keyDown(box(), { key: 'Enter' })
      })
      await waitFor(() => expect(box()).toHaveValue(QUESTION))
    }
    async function openChat(title: string) {
      fireEvent.keyDown(screen.getByRole('button', { name: 'Previous chats' }), { key: 'Enter' })
      const item = await screen.findByRole('menuitem', { name: new RegExp(title) })
      await act(async () => {
        fireEvent.click(item)
      })
      await screen.findByText(/answered in/)
    }

    it('closes the box and hands the question back when the day is really used up', async () => {
      await openSheet()
      getIncludedAiLimit.mockResolvedValue(says('platformAiDaily'))
      await askIt()
      expect(await screen.findByText("Today's AI is used up")).toBeInTheDocument()
      expect(box()).toBeDisabled()
      expect(screen.queryByText(QUESTION_TOO_BIG)).not.toBeInTheDocument()
    })

    it('keeps the box open when only this chat is too long, and says to start a new one', async () => {
      await openSheet()
      await openChat('A long chat')
      await askIt()
      expect(await screen.findByText(CHAT_TOO_BIG)).toBeInTheDocument()
      expect(box()).not.toBeDisabled()
      expect(screen.getByRole('button', { name: 'Send' })).not.toBeDisabled()
      expect(screen.queryByText("Today's AI is used up")).not.toBeInTheDocument()
      // What was said before is still there; the question is in the box, not twice.
      expect(screen.getByText('answered in long')).toBeInTheDocument()
      expect(screen.getAllByText(QUESTION)).toHaveLength(1)
    })

    it('says to ask a shorter question when the chat is already new', async () => {
      await openSheet()
      await askIt()
      expect(await screen.findByText(QUESTION_TOO_BIG)).toBeInTheDocument()
      expect(box()).not.toBeDisabled()
    })

    it('does not speak of today when the ceiling refused it', async () => {
      refusedAs = 'platformAiPaused'
      await openSheet()
      await askIt()
      expect(await screen.findByText(/left of the included AI for now/)).toBeInTheDocument()
      expect(screen.queryByText(/today/)).not.toBeInTheDocument()
      expect(box()).not.toBeDisabled()
    })

    it.each<[string, () => Promise<unknown>]>([
      ['cannot be reached', () => Promise.reject(new Error('offline'))],
      ['is refused', async () => ({ success: false, error: 'no' })],
    ])('is not closed when the second look %s', async (_what, second) => {
      await openSheet()
      getIncludedAiLimit.mockImplementation(second)
      await askIt()
      expect(await screen.findByText(QUESTION_TOO_BIG)).toBeInTheDocument()
      expect(box()).not.toBeDisabled()
    })

    it('is forgotten by a new chat, which looks again', async () => {
      await openSheet()
      await openChat('A long chat')
      await askIt()
      await screen.findByText(CHAT_TOO_BIG)
      const looked = getIncludedAiLimit.mock.calls.length

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
      })
      expect(screen.queryByText(CHAT_TOO_BIG)).not.toBeInTheDocument()
      expect(getIncludedAiLimit.mock.calls.length).toBe(looked + 1)
      expect(screen.getByText('Summarize the service history')).toBeInTheDocument()
    })

    it('opens a closed box in a new chat once there is AI again', async () => {
      await openSheet()
      getIncludedAiLimit.mockResolvedValueOnce(says('platformAiDaily'))
      await askIt()
      await waitFor(() => expect(box()).toBeDisabled())

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
      })
      expect(box()).not.toBeDisabled()
      expect(screen.queryByText("Today's AI is used up")).not.toBeInTheDocument()
    })

    it('is forgotten by another chat', async () => {
      await openSheet()
      await openChat('A long chat')
      await askIt()
      await screen.findByText(CHAT_TOO_BIG)
      await openChat('A short chat')
      expect(await screen.findByText('answered in short')).toBeInTheDocument()
      expect(screen.queryByText(CHAT_TOO_BIG)).not.toBeInTheDocument()
    })

    it('is forgotten by another record', async () => {
      const { rerender } = render(inWorkshop(sheet))
      fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
      await screen.findByPlaceholderText('Ask a question...')
      await askIt()
      await screen.findByText(QUESTION_TOO_BIG)

      rerender(
        inWorkshop(<AskAiSheet subject={{ type: 'vehicle', id: 'v2' }} title="2019 Volvo V70" />)
      )
      await waitFor(() => expect(screen.queryByText(QUESTION_TOO_BIG)).not.toBeInTheDocument())
      expect(box()).not.toBeDisabled()
    })

    it('does not reach into a new chat started while it was looking', async () => {
      await openSheet()
      let answer: (value: unknown) => void = () => undefined
      getIncludedAiLimit.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
      fireEvent.change(box(), { target: { value: QUESTION } })
      await act(async () => {
        fireEvent.keyDown(box(), { key: 'Enter' })
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
      })
      await act(async () => answer(says('platformAiDaily')))

      expect(box()).not.toBeDisabled()
      expect(box()).toHaveValue('')
      expect(screen.queryByText("Today's AI is used up")).not.toBeInTheDocument()
    })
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
