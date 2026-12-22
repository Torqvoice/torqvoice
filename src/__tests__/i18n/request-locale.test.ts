// @vitest-environment node
/**
 * `getTranslations({ locale })` answers in the language it was asked for.
 *
 * next-intl hands that locale to our request config, which ignored it and
 * loaded the texts of whoever made the request, so a message written for a
 * customer "in the workshop's language" came out in the sender's.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('next-intl/server', () => ({ getRequestConfig: (create: unknown) => create }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'accept-language': 'en' }),
  cookies: async () => ({ get: () => undefined }),
}))
vi.mock('@/i18n/user-locale', () => ({ savedUserLocale: async () => 'en' }))
vi.mock('@/lib/portal-slug', () => ({ resolvePortalOrg: async () => null }))
vi.mock('@/lib/db', () => ({ db: {} }))

import requestConfig from '@/i18n/request'

type Config = { locale: string; messages: { statusReport: { notify: { emailSubject: string } } } }
const configFor = requestConfig as unknown as (params: { locale?: string }) => Promise<Config>

describe('the texts of a request', () => {
  it('are in the language the caller names', async () => {
    const config = await configFor({ locale: 'nb' })
    expect(config.locale).toBe('nb')
    expect(config.messages.statusReport.notify.emailSubject).toContain('Statusoppdatering')
  })

  it("are in the reader's own language otherwise", async () => {
    expect((await configFor({})).locale).toBe('en')
    expect((await configFor({ locale: 'xx' })).locale).toBe('en')
  })
})
