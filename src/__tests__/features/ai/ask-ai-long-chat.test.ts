// @vitest-environment node
/**
 * A chat that has outgrown one request loses its oldest turns, and the model
 * is told so. That note takes room as well: added after the chat was cut to
 * size, it pushed a chat near the limit back over it, and the question was
 * refused as too long.
 */
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

type Message = { role: string; content: string }
const BUDGET = 1_000
const size = (messages: Message[]) => messages.reduce((sum, m) => sum + m.content.length, 0)

let sent: Message[] = []
vi.mock('@/lib/ai', () => ({
  aiClient: async () => ({
    fit: ([first, ...rest]: Message[]) => {
      const before = rest.length
      while (rest.length > 1 && size([first, ...rest]) > BUDGET) rest.splice(0, 2)
      return { messages: [first, ...rest], dropped: before - rest.length }
    },
    stream: async ({ messages }: { messages: Message[] }) => {
      sent = messages
      return (async function* () {
        yield { choices: [{ delta: { content: 'Yes.' } }] }
      })()
    },
  }),
}))

const history = Array.from({ length: 6 }, (_, n) => [
  { role: 'user', content: `q${n} ${'x'.repeat(95)}` },
  { role: 'assistant', content: `a${n} ${'x'.repeat(95)}` },
]).flat()

vi.mock('@/lib/get-auth-context', () => ({
  getAuthContext: async () => ({ organizationId: 'org', userId: 'user', isAdmin: true }),
}))
vi.mock('@/lib/backup/freeze', () => ({
  isRestoring: () => false,
  RESTORE_IN_PROGRESS_MESSAGE: '',
}))
vi.mock('@/lib/cached-session', () => ({ getCachedMembership: async () => null }))
vi.mock('@/lib/features', () => ({
  FeatureGatedError: class extends Error {},
  getFeatures: async () => ({ ai: true }),
}))
vi.mock('@/lib/ai-error-message', () => ({ aiErrorDescriber: async () => () => 'failed' }))
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en' }))
vi.mock('@/features/ai/Lib/askAiContext', () => ({
  buildAskAiContext: async () => ({ title: 'Golf', text: '', truncated: false }),
  askAiSystemPrompt: () => 'RECORD',
}))
vi.mock('@/lib/db', () => ({
  db: {
    appSetting: { findMany: async () => [] },
    organization: { findUnique: async () => ({ name: 'ZZ' }) },
    aiChat: {
      findFirst: async () => ({ id: 'chat', messages: [...history].reverse() }),
      update: async () => ({}),
    },
  },
}))

const { POST } = await import('@/app/api/protected/ai/chat/route')

describe('a long Ask AI chat', () => {
  it('fits with the note about its missing turns in it', async () => {
    const question = `the question ${'y'.repeat(150)}`
    const response = await POST(
      new NextRequest('http://localhost/api/protected/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          subject: { type: 'vehicle', id: 'v1' },
          chatId: 'chat',
          message: question,
          includedAi: true,
        }),
      })
    )
    await response.text()

    expect(sent[0].content).toContain('left out for length')
    expect(size(sent)).toBeLessThanOrEqual(BUDGET)
    expect(sent.at(-1)?.content).toBe(question)
    expect(sent.at(-2)?.content).toContain('a5')
  })
})
