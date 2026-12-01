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
  useAiSurface,
} from '@/features/ai/Components/IncludedAi'

const status = vi.fn()

const inWorkshop = (
  children: ReactNode,
  { included = true, possible = true, type = 'automotive', workshop = 'org' } = {}
) => (
  <ServiceTypeProvider serviceType={type}>
    <IncludedAiProvider workshop={workshop} possible={possible} included={included} status={status}>
      {children}
    </IncludedAiProvider>
  </ServiceTypeProvider>
)

const sheet = <AskAiSheet subject={{ type: 'vehicle', id: 'v1' }} title="2018 Volkswagen Golf" />
const DISCLAIMER = /Answers are generated from the records/
const NOTICE =
  "Included AI, run by Anthropic. Your question and this vehicle's details are sent there. Check the answers."

const ready = () =>
  waitFor(() => expect(screen.getByText('Summarize the service history')).not.toBeDisabled())

/** The sheet, opened in a tab whose layout said the same as the server says now. */
async function openSheet(options?: Parameters<typeof inWorkshop>[1]) {
  if (options?.included === false) {
    status.mockResolvedValue({ success: true, data: { included: false } })
  }
  render(inWorkshop(sheet, options))
  fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
  await screen.findByPlaceholderText('Ask a question...')
  await waitFor(() => expect(status).toHaveBeenCalled())
  await act(async () => undefined)
}

beforeEach(() => {
  getIncludedAiLimit.mockReset().mockResolvedValue({ success: true, data: null })
  status.mockReset().mockResolvedValue({ success: true, data: { included: true } })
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

    describe('while the second look stalls', () => {
      async function refusedAndStalled() {
        await openSheet()
        getIncludedAiLimit.mockImplementation(() => new Promise(() => undefined))
        fireEvent.change(box(), { target: { value: QUESTION } })
        await act(async () => {
          fireEvent.keyDown(box(), { key: 'Enter' })
        })
        expect(box()).toBeDisabled()
      }

      it('is let go by Stop', async () => {
        await refusedAndStalled()
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
        })
        expect(box()).not.toBeDisabled()
        expect(screen.getByText('Stopped.')).toBeInTheDocument()
      })

      it('is let go by a new chat', async () => {
        await refusedAndStalled()
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
        })
        expect(box()).not.toBeDisabled()
        expect(box()).toHaveValue('')
      })

      it('is let go by closing', async () => {
        await refusedAndStalled()
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
        await screen.findByPlaceholderText('Ask a question...')
        await waitFor(() => expect(box()).not.toBeDisabled())
      })

      it('is let go after a while, as not limited', async () => {
        await openSheet()
        vi.useFakeTimers({ shouldAdvanceTime: true })
        getIncludedAiLimit.mockImplementation(() => new Promise(() => undefined))
        fireEvent.change(box(), { target: { value: QUESTION } })
        await act(async () => {
          fireEvent.keyDown(box(), { key: 'Enter' })
        })
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5_100)
        })
        vi.useRealTimers()
        expect(await screen.findByText(QUESTION_TOO_BIG)).toBeInTheDocument()
        expect(box()).not.toBeDisabled()
        expect(box()).toHaveValue(QUESTION)
      })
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
      await ready()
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

describe('a tab kept open while something changed', () => {
  const box = () => screen.getByPlaceholderText('Ask a question...')
  const says = (included: boolean) => ({ success: true, data: { included } })
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }))

  it('shows the notice once the AI in the plan was switched on', async () => {
    render(inWorkshop(sheet, { included: false }))
    open()
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
  })

  it('drops the notice once the workshop connected its own provider', async () => {
    status.mockResolvedValue(says(false))
    render(inWorkshop(sheet))
    open()
    expect(await screen.findByText(DISCLAIMER)).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })

  it('asks again each time it is opened', async () => {
    status.mockResolvedValueOnce(says(false))
    render(inWorkshop(sheet, { included: false }))
    open()
    await screen.findByText(DISCLAIMER)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    open()
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
  })

  it('sends nothing before it knows, and says what it knew', async () => {
    let answer: (value: unknown) => void = () => undefined
    status.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(''))
    vi.stubGlobal('fetch', fetchMock)
    render(inWorkshop(sheet, { included: false }))
    open()
    await screen.findByPlaceholderText('Ask a question...')
    fireEvent.change(box(), { target: { value: 'Brakes?' } })
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    await act(async () => {
      fireEvent.keyDown(box(), { key: 'Enter' })
    })
    expect(fetchMock).not.toHaveBeenCalled()

    await act(async () => answer(says(true)))
    await act(async () => {
      fireEvent.keyDown(box(), { key: 'Enter' })
    })
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({ includedAi: true })
    vi.unstubAllGlobals()
  })

  it.each<[string, () => Promise<unknown>]>([
    ['the server cannot be reached', () => Promise.reject(new Error('offline'))],
    ['the answer is a refusal', async () => ({ success: false, error: 'no' })],
    ['an older build is asked', async () => undefined],
  ])('shows the notice when %s', async (_what, failing) => {
    status.mockImplementation(failing)
    render(inWorkshop(sheet, { included: false }))
    open()
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    await ready()
  })

  it('does not wait for an answer that never comes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    status.mockImplementation(() => new Promise(() => undefined))
    render(inWorkshop(sheet, { included: false }))
    open()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100)
    })
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    await ready()
    vi.useRealTimers()
  })

  it('never asks where the AI in the plan cannot be', async () => {
    render(inWorkshop(sheet, { included: false, possible: false }))
    open()
    expect(await screen.findByText(DISCLAIMER)).toBeInTheDocument()
    await ready()
    expect(status).not.toHaveBeenCalled()
    expect(getIncludedAiLimit).not.toHaveBeenCalled()
  })

  it('shows the notice and keeps the question when the server refuses it unsaid', async () => {
    status.mockResolvedValue(says(false))
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error: 'no', gated: { feature: 'platformAiNotice' } }, { status: 403 })
      )
    )
    render(inWorkshop(sheet, { included: false }))
    open()
    await ready()
    fireEvent.change(box(), { target: { value: 'Brakes?' } })
    await act(async () => {
      fireEvent.keyDown(box(), { key: 'Enter' })
    })
    expect(await screen.findByText(/Read what is sent, then try again/)).toBeInTheDocument()
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    expect(box()).toHaveValue('Brakes?')
    expect(box()).not.toBeDisabled()
    vi.unstubAllGlobals()
  })

  it('learns it from any other button that is refused', async () => {
    render(
      inWorkshop(
        <>
          <IncludedAiNotice use="document" />
          <UpgradeGateDialog />
        </>,
        { included: false }
      )
    )
    act(() => {
      handleGated({ gated: { feature: 'platformAiNotice' } })
    })
    expect(screen.getByText(/The photo is sent/)).toBeInTheDocument()
    expect(await screen.findByText('AI included in your plan')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('starts over from the layout in another workshop', async () => {
    status.mockResolvedValue(says(false))
    const { rerender } = render(inWorkshop(<IncludedAiNotice use="document" />))
    rerender(inWorkshop(<IncludedAiNotice use="document" />, { workshop: 'other' }))
    expect(screen.getByText(/The photo is sent/)).toBeInTheDocument()
  })
})

describe('a place that stays mounted while it is closed', () => {
  const Surface = ({ holds }: { holds: string | boolean | null }) => {
    const { ready } = useAiSurface(holds)
    return <button disabled={!ready}>send</button>
  }
  const asked = () => status.mock.calls.length
  const settle = () => act(async () => undefined)

  it('asks for each thing it holds, and sends nothing in between', async () => {
    const { rerender } = render(inWorkshop(<Surface holds="summary" />))
    await settle()
    expect(screen.getByText('send')).not.toBeDisabled()

    status.mockImplementation(() => new Promise(() => undefined))
    rerender(inWorkshop(<Surface holds="issues" />))
    expect(screen.getByText('send')).toBeDisabled()
    expect(asked()).toBe(2)
  })

  it('asks again when it is opened again', async () => {
    const { rerender } = render(inWorkshop(<Surface holds />))
    await settle()
    rerender(inWorkshop(<Surface holds={false} />))
    expect(screen.getByText('send')).toBeDisabled()
    rerender(inWorkshop(<Surface holds />))
    await settle()
    expect(screen.getByText('send')).not.toBeDisabled()
    expect(asked()).toBe(2)
  })
})

describe('an answer that comes back late', () => {
  const box = () => screen.getByPlaceholderText('Ask a question...')

  it('about the limit does not close the box after a good answer', async () => {
    let late: (value: unknown) => void = () => undefined
    getIncludedAiLimit.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('{"t":"delta","d":"In May."}\n{"t":"chat","id":"c1"}\n{"t":"done"}\n')
      )
    )
    await openSheet()
    const looked = getIncludedAiLimit.mock.calls.length
    fireEvent.change(box(), { target: { value: 'Brakes?' } })
    await act(async () => {
      fireEvent.keyDown(box(), { key: 'Enter' })
    })
    expect(await screen.findByText('In May.')).toBeInTheDocument()
    await act(async () => late({ success: true, data: 'platformAiDaily' }))

    expect(box()).not.toBeDisabled()
    expect(screen.queryByText("Today's AI is used up")).not.toBeInTheDocument()
    // Asked again now that the answer is in.
    expect(getIncludedAiLimit.mock.calls.length).toBe(looked + 1)
    vi.unstubAllGlobals()
  })

  it('closes the box when the answer used up the day', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"t":"delta","d":"In May."}\n{"t":"done"}\n'))
    )
    await openSheet()
    getIncludedAiLimit.mockResolvedValue({ success: true, data: 'platformAiDaily' })
    fireEvent.change(box(), { target: { value: 'Brakes?' } })
    await act(async () => {
      fireEvent.keyDown(box(), { key: 'Enter' })
    })
    expect(await screen.findByText("Today's AI is used up")).toBeInTheDocument()
    expect(screen.getByText('In May.')).toBeInTheDocument()
    vi.unstubAllGlobals()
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
