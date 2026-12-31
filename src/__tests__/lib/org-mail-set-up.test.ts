// @vitest-environment node
/** Whether a workshop's mail has anywhere to go: what the portal settings warn about. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  own: null as string | null,
  named: null as string | null,
  system: {} as Record<string, string>,
}))
vi.mock('@/lib/db', () => ({
  db: {
    systemSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
        state.system[where.key] ? { value: state.system[where.key] } : null
      ),
      findMany: vi.fn(async ({ where }: { where: { key: { in: string[] } } }) =>
        where.key.in
          .filter((key) => state.system[key])
          .map((key) => ({ key, value: state.system[key] }))
      ),
    },
  },
}))
vi.mock('@/features/integrations/Lib/messaging', () => ({
  asLegacyMap: vi.fn(),
  channelProvider: async () => state.own,
  channelSettings: vi.fn(),
  legacyProviderNamed: async () => state.named,
}))

import { SYSTEM_SETTING_KEYS } from '@/features/admin/Schema/systemSettingsSchema'
import { orgMailIsSetUp } from '@/lib/email'

beforeEach(() => {
  state.own = null
  state.named = null
  state.system = {}
  vi.stubEnv('SMTP_HOST', '')
})
afterEach(() => vi.unstubAllEnvs())

describe('orgMailIsSetUp', () => {
  it('is false on an install where nobody set up email', async () => {
    expect(await orgMailIsSetUp('org')).toBe(false)
  })

  it('is true with a mail server from the environment or the admin settings', async () => {
    vi.stubEnv('SMTP_HOST', 'mail.example.com')
    expect(await orgMailIsSetUp('org')).toBe(true)
    vi.stubEnv('SMTP_HOST', '')
    state.system[SYSTEM_SETTING_KEYS.SMTP_HOST] = 'mail.example.com'
    expect(await orgMailIsSetUp('org')).toBe(true)
  })

  it('is true with a provider of the workshop, and false with one never finished', async () => {
    state.own = 'postmark'
    expect(await orgMailIsSetUp('org')).toBe(true)
    state.own = null
    state.named = 'postmark'
    vi.stubEnv('SMTP_HOST', 'mail.example.com')
    // The mail is refused then, not sent through the platform's server.
    expect(await orgMailIsSetUp('org')).toBe(false)
  })
})
