// @vitest-environment node
/**
 * A mail the provider refuses is an error, whichever provider it is.
 *
 * Resend's client never throws: a refused mail (an unverified domain, a bad
 * address, an expired key) comes back as `{ data: null, error }`. Ignoring that
 * told the workshop its invoice was sent when nothing had left.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { send, settings } = vi.hoisted(() => ({
  send: vi.fn(),
  settings: { value: new Map<string, string>() },
}))
vi.mock('resend', () => ({
  Resend: class {
    emails = { send }
  },
}))
vi.mock('@/lib/db', () => ({
  db: {
    systemSetting: {
      findUnique: vi.fn(async () => ({ value: 'resend' })),
      findMany: vi.fn(),
    },
  },
}))
vi.mock('@/features/integrations/Lib/messaging', () => ({
  asLegacyMap: () => settings.value,
  channelProvider: async () => 'resend',
  channelSettings: async () => settings.value,
  legacyProviderNamed: async () => null,
}))

import { SYSTEM_SETTING_KEYS } from '@/features/admin/Schema/systemSettingsSchema'
import { ORG_EMAIL_KEYS } from '@/features/email/Schema/emailSettingsSchema'
import { db } from '@/lib/db'
import { sendMail, sendOrgMail } from '@/lib/email'

const mail = {
  from: 'Shop <shop@example.com>',
  to: 'customer@example.com',
  subject: 'Your invoice',
  html: '<p>Hello</p>',
}
const refusal = {
  data: null,
  error: { name: 'validation_error', message: 'The example.com domain is not verified.' },
}

beforeEach(() => {
  send.mockReset()
  settings.value = new Map([
    [ORG_EMAIL_KEYS.EMAIL_PROVIDER, 'resend'],
    [ORG_EMAIL_KEYS.EMAIL_RESEND_API_KEY, 're_test'],
  ])
  vi.mocked(db.systemSetting.findMany).mockResolvedValue([
    { key: SYSTEM_SETTING_KEYS.RESEND_API_KEY, value: 're_test' },
  ] as never)
})

describe('a mail Resend refuses', () => {
  it("fails the workshop's send with the reason Resend gave", async () => {
    send.mockResolvedValue(refusal)
    await expect(sendOrgMail('org_1', mail)).rejects.toThrow(
      'The example.com domain is not verified.'
    )
  })

  it("fails the platform's send too", async () => {
    send.mockResolvedValue(refusal)
    await expect(sendMail(mail)).rejects.toThrow('The example.com domain is not verified.')
  })

  it('goes through quietly when Resend takes it', async () => {
    send.mockResolvedValue({ data: { id: 'mail_1' }, error: null })
    await expect(sendOrgMail('org_1', mail)).resolves.toBeUndefined()
    expect(send).toHaveBeenCalledTimes(1)
  })
})
